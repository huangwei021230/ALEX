#include "crow.h"
#include "nlohmann/json.hpp"
#include "alex_trace.h"
#include <fstream>
#include <sstream>
#include <string>
#include <unordered_map>
#include <mutex>
#include <random>
#include <cmath>

using json = nlohmann::json;
using alex_index_t = alex::Alex<double, int>;
using tracer_t = alex_trace::AlexTracer<double, int>;

static std::string get_content_type(const std::string& path) {
    static const std::unordered_map<std::string, std::string> types = {
        {".html", "text/html"},
        {".css", "text/css"},
        {".js", "application/javascript"},
        {".json", "application/json"},
        {".png", "image/png"},
        {".jpg", "image/jpeg"},
        {".svg", "image/svg+xml"},
        {".ico", "image/x-icon"},
    };
    auto dot = path.rfind('.');
    if (dot != std::string::npos) {
        auto it = types.find(path.substr(dot));
        if (it != types.end()) return it->second;
    }
    return "application/octet-stream";
}

static std::string find_static_dir() {
    for (const auto& candidate : {"live-demo", "../live-demo"}) {
        std::ifstream test(std::string(candidate) + "/index.html");
        if (test.good()) return candidate;
    }
    return "live-demo";
}

static json tree_snapshot_to_json(const alex_trace::TreeSnapshot& snap) {
    json j;
    j["tree_depth"] = snap.tree_depth;

    j["model_nodes"] = json::array();
    for (auto& mn : snap.model_nodes) {
        json node;
        node["node_id"] = mn.node_id;
        node["level"] = mn.level;
        node["slope"] = mn.slope;
        node["intercept"] = mn.intercept;
        node["num_children"] = mn.num_children;
        node["duplication_factor"] = mn.duplication_factor;
        node["child_ids"] = mn.child_ids;
        j["model_nodes"].push_back(node);
    }

    j["data_nodes"] = json::array();
    for (auto& dn : snap.data_nodes) {
        json node;
        node["node_id"] = dn.node_id;
        node["level"] = dn.level;
        node["slope"] = dn.slope;
        node["intercept"] = dn.intercept;
        node["num_keys"] = dn.num_keys;
        node["data_capacity"] = dn.data_capacity;
        node["fill_ratio"] = dn.fill_ratio;
        node["duplication_factor"] = dn.duplication_factor;
        j["data_nodes"].push_back(node);
    }

    j["edges"] = json::array();
    for (auto& e : snap.edges) {
        json edge;
        edge["parent_id"] = e.parent_id;
        edge["child_id"] = e.child_id;
        edge["bucket_id"] = e.bucket_id;
        j["edges"].push_back(edge);
    }

    return j;
}

static json stats_json(const alex_index_t& index) {
    json s;
    auto stats = index.get_stats();
    s["num_keys"] = stats.num_keys;
    s["num_inserts"] = stats.num_inserts;
    s["num_lookups"] = stats.num_lookups;
    return s;
}

static json gapped_array_to_json(const alex_trace::GappedArrayInfo& ga) {
    json j;
    j["node_id"] = ga.node_id;
    j["capacity"] = ga.capacity;
    j["num_keys"] = ga.num_keys;
    j["fill_ratio"] = ga.fill_ratio;
    j["keys"] = json::array();
    for (auto& slot : ga.slots) {
        json s;
        s["filled"] = slot.filled;
        s["key"] = slot.key;
        j["keys"].push_back(s);
    }
    return j;
}

static json exp_search_to_json(const alex_trace::ExpSearchTrace& es) {
    json j;
    j["predicted_pos"] = es.predicted_pos;
    j["actual_pos"] = es.actual_pos;
    j["direction"] = es.direction;
    j["num_steps"] = es.num_steps;
    j["model_error"] = es.model_error;
    j["steps"] = json::array();
    for (auto& step : es.steps) {
        json s;
        s["bound"] = step.bound;
        s["range_left"] = step.range_left;
        s["range_right"] = step.range_right;
        s["direction"] = step.direction;
        j["steps"].push_back(s);
    }
    return j;
}

static json tree_path_to_json(const std::vector<alex_trace::TraversalPathEntry>& path) {
    json arr = json::array();
    for (auto& entry : path) {
        json e;
        e["node_id"] = entry.node_id;
        e["bucket_id"] = entry.bucket_id;
        e["level"] = entry.level;
        e["is_leaf"] = entry.is_leaf;
        arr.push_back(e);
    }
    return arr;
}

struct AlexState {
    // Keep nodes small so the front-end can show gapped arrays comfortably
    // and so inserts overflow fast enough to produce multi-level inner trees.
    static constexpr int kDemoMaxNodeSize = 256;

    alex_index_t index;
    tracer_t tracer;
    std::mutex mtx;
    std::mt19937 rng{std::random_device{}()};
    int next_payload = 11;

    void configure_index() {
        index.set_max_node_size(kDemoMaxNodeSize);
    }

    void init() {
        configure_index();
        std::vector<std::pair<double, int>> bulk_data;
        for (int i = 1; i <= 10; i++) {
            bulk_data.push_back({static_cast<double>(i * 10), i});
        }
        index.bulk_load(bulk_data.data(), static_cast<int>(bulk_data.size()));
    }

    void reset() {
        index.~alex_index_t();
        new (&index) alex_index_t();
        tracer.reset_ids();
        next_payload = 11;
        init();
    }

    // Build a demo-friendly tree: bulk-load a small seed, then perform many
    // random inserts to trigger data-node splits and grow a second inner level.
    void bulk_load_demo() {
        index.~alex_index_t();
        new (&index) alex_index_t();
        tracer.reset_ids();
        next_payload = 11;
        configure_index();

        std::vector<std::pair<double, int>> bulk_data;
        const int kSeedKeys = 32;
        for (int i = 1; i <= kSeedKeys; i++) {
            bulk_data.push_back({static_cast<double>(i * 10), i});
        }
        index.bulk_load(bulk_data.data(), static_cast<int>(bulk_data.size()));
        next_payload = kSeedKeys + 1;

        // Inject enough inserts (clustered + uniform) to force overflows and
        // downward splits, producing multi-level inner structure.
        const int kExtraInserts = 240;
        double lo = 5.0, hi = static_cast<double>(kSeedKeys) * 10.0 + 5.0;
        std::uniform_real_distribution<double> uni(lo, hi);
        for (int i = 0; i < kExtraInserts; i++) {
            double key = std::round(uni(rng) * 100.0) / 100.0;
            index.insert(key, next_payload++);
        }
    }

    double get_key_range_min() {
        auto it = index.begin();
        if (it == index.end()) return 0.0;
        return it.key();
    }

    double get_key_range_max() {
        double max_key = 0.0;
        for (auto it = index.begin(); it != index.end(); ++it) {
            max_key = it.key();
        }
        return max_key;
    }

    double gen_uniform_key() {
        double lo = get_key_range_min();
        double hi = get_key_range_max();
        std::uniform_real_distribution<double> dist(lo * 0.5, hi * 1.5);
        return std::round(dist(rng) * 100.0) / 100.0;
    }

    double gen_zipf_key() {
        double lo = get_key_range_min();
        double hi = get_key_range_max();
        double range = hi - lo;
        std::uniform_real_distribution<double> u(0.0, 1.0);
        double alpha = 1.5;
        double sample = u(rng);
        double skewed = std::pow(sample, alpha);
        return std::round((lo + skewed * range) * 100.0) / 100.0;
    }

    double pick_random_existing_key() {
        auto stats = index.get_stats();
        int n = stats.num_keys;
        if (n == 0) return 0.0;
        std::uniform_int_distribution<int> dist(0, n - 1);
        int target = dist(rng);
        auto it = index.begin();
        for (int i = 0; i < target && it != index.end(); i++, ++it) {}
        return it.key();
    }
};

int main() {
    crow::SimpleApp app;
    std::string static_dir = find_static_dir();

    AlexState state;
    state.init();

    auto static_handler = [&static_dir](const crow::request& req) {
        std::string path = req.url.substr(1);
        if (path.empty()) path = "index.html";
        if (path.find("..") != std::string::npos)
            return crow::response(403, "Forbidden");
        std::ifstream file(static_dir + "/" + path);
        if (!file.good()) return crow::response(404, "Not found");
        std::ostringstream ss;
        ss << file.rdbuf();
        auto resp = crow::response(200, ss.str());
        resp.set_header("Content-Type", get_content_type(path));
        return resp;
    };

    CROW_CATCHALL_ROUTE(app)(static_handler);

    CROW_WEBSOCKET_ROUTE(app, "/ws")
        .onopen([&state](crow::websocket::connection& conn) {
            json hello;
            hello["action"] = "hello";
            hello["message"] = "Welcome to ALEX Live Demo";
            {
                std::lock_guard<std::mutex> lock(state.mtx);
                hello["stats"] = stats_json(state.index);
            }
            conn.send_text(hello.dump());
        })
        .onmessage([&state](crow::websocket::connection& conn, const std::string& data, bool) {
            try {
                auto msg = json::parse(data);
                std::string action = msg.value("action", "");
                json resp;

                std::lock_guard<std::mutex> lock(state.mtx);

                if (action == "get_tree") {
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "tree";
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else if (action == "get_stats") {
                    resp["action"] = "stats";
                    resp["stats"] = stats_json(state.index);

                } else if (action == "reset") {
                    state.reset();
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "reset_ok";
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else if (action == "insert_uniform") {
                    double key = state.gen_uniform_key();
                    auto trace = state.tracer.trace_insert(state.index, key, state.next_payload++);
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "insert_result";
                    resp["op"] = "insert_uniform";
                    resp["key"] = key;
                    resp["tree_path"] = tree_path_to_json(trace.tree_path);
                    resp["data_node"] = gapped_array_to_json(trace.data_node);
                    resp["exponential_search"] = exp_search_to_json(trace.exponential_search);
                    resp["insert_position"] = trace.insert_position;
                    resp["num_shifts"] = trace.num_shifts;
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else if (action == "insert_skew") {
                    double key = state.gen_zipf_key();
                    auto trace = state.tracer.trace_insert(state.index, key, state.next_payload++);
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "insert_result";
                    resp["op"] = "insert_skew";
                    resp["key"] = key;
                    resp["tree_path"] = tree_path_to_json(trace.tree_path);
                    resp["data_node"] = gapped_array_to_json(trace.data_node);
                    resp["exponential_search"] = exp_search_to_json(trace.exponential_search);
                    resp["insert_position"] = trace.insert_position;
                    resp["num_shifts"] = trace.num_shifts;
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else if (action == "bulk_load") {
                    state.bulk_load_demo();
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "bulk_load_ok";
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else if (action == "insert_many") {
                    int n = msg.value("count", 50);
                    if (n < 1) n = 1;
                    if (n > 500) n = 500;
                    std::string mode = msg.value("mode", std::string("uniform"));
                    alex_trace::OperationTrace last_trace{};
                    double last_key = 0.0;
                    for (int i = 0; i < n; i++) {
                        double key = (mode == "skew") ? state.gen_zipf_key()
                                                      : state.gen_uniform_key();
                        last_trace = state.tracer.trace_insert(
                            state.index, key, state.next_payload++);
                        last_key = key;
                    }
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "insert_many_ok";
                    resp["count"] = n;
                    resp["last_key"] = last_key;
                    resp["tree_path"] = tree_path_to_json(last_trace.tree_path);
                    resp["data_node"] = gapped_array_to_json(last_trace.data_node);
                    resp["exponential_search"] =
                        exp_search_to_json(last_trace.exponential_search);
                    resp["insert_position"] = last_trace.insert_position;
                    resp["num_shifts"] = last_trace.num_shifts;
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else if (action == "get_data_node") {
                    int node_id = msg.value("node_id", -1);
                    state.tracer.dump_tree(state.index);
                    auto ga = state.tracer.get_data_node_by_id(node_id);
                    resp["action"] = "data_node";
                    resp["node_id"] = node_id;
                    resp["data_node"] = gapped_array_to_json(ga);

                } else if (action == "lookup") {
                    double key;
                    if (msg.contains("key") && !msg["key"].is_null()) {
                        key = msg["key"].get<double>();
                    } else {
                        key = state.pick_random_existing_key();
                    }
                    auto trace = state.tracer.trace_lookup(state.index, key);
                    auto snap = state.tracer.dump_tree(state.index);
                    resp["action"] = "lookup_result";
                    resp["key"] = key;
                    resp["tree_path"] = tree_path_to_json(trace.tree_path);
                    resp["data_node"] = gapped_array_to_json(trace.data_node);
                    resp["exponential_search"] = exp_search_to_json(trace.exponential_search);
                    resp["tree"] = tree_snapshot_to_json(snap);
                    resp["stats"] = stats_json(state.index);

                } else {
                    resp["action"] = "error";
                    resp["message"] = "Unknown action: " + action;
                }

                conn.send_text(resp.dump());
            } catch (const std::exception& e) {
                json err;
                err["action"] = "error";
                err["message"] = std::string("Error: ") + e.what();
                conn.send_text(err.dump());
            }
        })
        .onclose([](crow::websocket::connection&, const std::string&) {
        });

    CROW_LOG_INFO << "Listening on http://localhost:8887";
    app.port(8887).run();
    return 0;
}
