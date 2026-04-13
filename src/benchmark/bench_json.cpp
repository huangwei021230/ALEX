// Benchmark that outputs JSON data for the ALEX interactive demo.
// Runs multiple scenarios and collects per-batch throughput, tree stats,
// gapped array metrics, and search iteration counts.

#include "../core/alex.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#define KEY_TYPE double
#define PAYLOAD_TYPE double

// ── helpers ──────────────────────────────────────────────────────────────────

static std::mt19937_64 g_rng(42);

// Generate sorted keys with different distributions
std::vector<KEY_TYPE> generate_keys(const std::string& dist, int n) {
    std::vector<KEY_TYPE> keys(n);
    if (dist == "uniform") {
        std::uniform_real_distribution<double> d(0, 1e8);
        for (int i = 0; i < n; i++) keys[i] = d(g_rng);
    } else if (dist == "lognormal") {
        std::lognormal_distribution<double> d(0, 2);
        for (int i = 0; i < n; i++) keys[i] = d(g_rng);
    } else if (dist == "normal") {
        std::normal_distribution<double> d(5e7, 1e7);
        for (int i = 0; i < n; i++) keys[i] = d(g_rng);
    } else {
        // "sequential" – near-linear with small noise
        for (int i = 0; i < n; i++)
            keys[i] = i * 1.0 + (g_rng() % 100) * 0.001;
    }
    std::sort(keys.begin(), keys.end());
    // remove duplicates
    keys.erase(std::unique(keys.begin(), keys.end()), keys.end());
    return keys;
}

// Escape a string for JSON (minimal)
std::string jstr(const std::string& s) { return "\"" + s + "\""; }

// ── scenario runner ──────────────────────────────────────────────────────────

struct BatchRecord {
    int batch;
    int total_keys;
    double lookup_throughput;   // ops/sec
    double insert_throughput;   // ops/sec
    double mixed_throughput;    // ops/sec
    int num_model_nodes;
    int num_data_nodes;
    int num_expand_and_retrains;
    int num_sideways_splits;
    int num_downward_splits;
    int num_model_node_expansions;
    long long num_node_lookups;
};

struct ScenarioResult {
    std::string name;
    std::string distribution;
    double insert_frac;
    int init_keys;
    int total_keys;
    std::vector<BatchRecord> batches;
    // final aggregate
    double final_lookup_tput;
    double final_insert_tput;
    double final_mixed_tput;
    // final tree shape
    int final_model_nodes;
    int final_data_nodes;
    int final_keys;
};

ScenarioResult run_scenario(const std::string& name,
                            const std::string& dist,
                            int total_n,
                            int init_n,
                            int batch_size,
                            double insert_frac) {
    ScenarioResult res;
    res.name = name;
    res.distribution = dist;
    res.insert_frac = insert_frac;
    res.init_keys = init_n;
    res.total_keys = total_n;

    auto all_keys = generate_keys(dist, total_n + 10000);
    if ((int)all_keys.size() < total_n) total_n = all_keys.size();

    // Bulk load
    std::vector<std::pair<KEY_TYPE, PAYLOAD_TYPE>> values(init_n);
    for (int i = 0; i < init_n; i++) {
        values[i] = {all_keys[i], static_cast<PAYLOAD_TYPE>(i)};
    }

    alex::Alex<KEY_TYPE, PAYLOAD_TYPE> index;
    index.bulk_load(values.data(), init_n);

    int i = init_n;
    int num_inserts_per_batch = static_cast<int>(batch_size * insert_frac);
    int num_lookups_per_batch = batch_size - num_inserts_per_batch;

    double cum_lookup_time = 0, cum_insert_time = 0;
    long long cum_lookups = 0, cum_inserts = 0;
    PAYLOAD_TYPE sum = 0;
    int batch_no = 0;

    while (i < total_n) {
        batch_no++;

        // Lookups
        double batch_lookup_ns = 0;
        if (num_lookups_per_batch > 0 && i > 0) {
            std::uniform_int_distribution<int> ldist(0, i - 1);
            auto t0 = std::chrono::high_resolution_clock::now();
            for (int j = 0; j < num_lookups_per_batch; j++) {
                KEY_TYPE key = all_keys[ldist(g_rng)];
                auto* p = index.get_payload(key);
                if (p) sum += *p;
            }
            auto t1 = std::chrono::high_resolution_clock::now();
            batch_lookup_ns = std::chrono::duration_cast<std::chrono::nanoseconds>(t1 - t0).count();
            cum_lookup_time += batch_lookup_ns;
            cum_lookups += num_lookups_per_batch;
        }

        // Inserts
        int actual_inserts = std::min(num_inserts_per_batch, total_n - i);
        double batch_insert_ns = 0;
        if (actual_inserts > 0) {
            auto t0 = std::chrono::high_resolution_clock::now();
            for (int j = 0; j < actual_inserts; j++) {
                index.insert(all_keys[i + j], static_cast<PAYLOAD_TYPE>(i + j));
            }
            auto t1 = std::chrono::high_resolution_clock::now();
            batch_insert_ns = std::chrono::duration_cast<std::chrono::nanoseconds>(t1 - t0).count();
            cum_insert_time += batch_insert_ns;
            cum_inserts += actual_inserts;
        }
        i += actual_inserts;

        auto& st = index.get_stats();
        double batch_time = batch_lookup_ns + batch_insert_ns;
        int batch_ops = num_lookups_per_batch + actual_inserts;

        BatchRecord br;
        br.batch = batch_no;
        br.total_keys = st.num_keys;
        br.lookup_throughput = (batch_lookup_ns > 0) ? num_lookups_per_batch / batch_lookup_ns * 1e9 : 0;
        br.insert_throughput = (batch_insert_ns > 0) ? actual_inserts / batch_insert_ns * 1e9 : 0;
        br.mixed_throughput  = (batch_time > 0) ? batch_ops / batch_time * 1e9 : 0;
        br.num_model_nodes = st.num_model_nodes;
        br.num_data_nodes = st.num_data_nodes;
        br.num_expand_and_retrains = st.num_expand_and_retrains;
        br.num_sideways_splits = st.num_sideways_splits;
        br.num_downward_splits = st.num_downward_splits;
        br.num_model_node_expansions = st.num_model_node_expansions;
        br.num_node_lookups = st.num_node_lookups;
        res.batches.push_back(br);

        if (actual_inserts < num_inserts_per_batch) break;
    }

    // Final stats
    res.final_lookup_tput = (cum_lookup_time > 0) ? cum_lookups / cum_lookup_time * 1e9 : 0;
    res.final_insert_tput = (cum_insert_time > 0) ? cum_inserts / cum_insert_time * 1e9 : 0;
    double total_time = cum_lookup_time + cum_insert_time;
    long long total_ops = cum_lookups + cum_inserts;
    res.final_mixed_tput = (total_time > 0) ? total_ops / total_time * 1e9 : 0;

    auto& st = index.get_stats();
    res.final_model_nodes = st.num_model_nodes;
    res.final_data_nodes = st.num_data_nodes;
    res.final_keys = st.num_keys;

    // volatile use of sum to prevent optimizing out lookups
    if (sum == -999999) std::cout << sum;
    return res;
}

// ── JSON serialization ───────────────────────────────────────────────────────

void write_batch_json(std::ostream& os, const BatchRecord& b) {
    os << "{";
    os << "\"batch\":" << b.batch;
    os << ",\"total_keys\":" << b.total_keys;
    os << ",\"lookup_tput\":" << std::fixed << std::setprecision(1) << b.lookup_throughput;
    os << ",\"insert_tput\":" << b.insert_throughput;
    os << ",\"mixed_tput\":" << b.mixed_throughput;
    os << ",\"model_nodes\":" << b.num_model_nodes;
    os << ",\"data_nodes\":" << b.num_data_nodes;
    os << ",\"retrains\":" << b.num_expand_and_retrains;
    os << ",\"sideways_splits\":" << b.num_sideways_splits;
    os << ",\"downward_splits\":" << b.num_downward_splits;
    os << ",\"model_expansions\":" << b.num_model_node_expansions;
    os << ",\"node_lookups\":" << b.num_node_lookups;
    os << "}";
}

void write_scenario_json(std::ostream& os, const ScenarioResult& s) {
    os << "{";
    os << "\"name\":" << jstr(s.name);
    os << ",\"distribution\":" << jstr(s.distribution);
    os << ",\"insert_frac\":" << s.insert_frac;
    os << ",\"init_keys\":" << s.init_keys;
    os << ",\"total_keys\":" << s.total_keys;
    os << ",\"final_lookup_tput\":" << std::fixed << std::setprecision(1) << s.final_lookup_tput;
    os << ",\"final_insert_tput\":" << s.final_insert_tput;
    os << ",\"final_mixed_tput\":" << s.final_mixed_tput;
    os << ",\"final_model_nodes\":" << s.final_model_nodes;
    os << ",\"final_data_nodes\":" << s.final_data_nodes;
    os << ",\"final_keys\":" << s.final_keys;
    os << ",\"batches\":[";
    for (size_t i = 0; i < s.batches.size(); i++) {
        if (i > 0) os << ",";
        write_batch_json(os, s.batches[i]);
    }
    os << "]}";
}

// ── main ─────────────────────────────────────────────────────────────────────

int main() {
    const int TOTAL_N = 500000;   // 500K keys total
    const int INIT_N  = 200000;   // 200K bulk loaded
    const int BATCH   = 10000;    // 10K ops per batch

    std::vector<ScenarioResult> results;

    std::cerr << "Running scenarios..." << std::endl;

    // ── 1. Read throughput across distributions (insert_frac = 0) ──
    std::vector<std::string> dists = {"uniform", "lognormal", "normal", "sequential"};
    for (auto& d : dists) {
        std::cerr << "  read-only / " << d << std::endl;
        // For read-only: bulk load all keys, then just do lookups
        results.push_back(run_scenario(
            "read_" + d, d, TOTAL_N, TOTAL_N - 1, BATCH, 0.0));
    }

    // ── 2. Write-heavy across distributions (insert_frac = 1.0) ──
    for (auto& d : dists) {
        std::cerr << "  write-heavy / " << d << std::endl;
        results.push_back(run_scenario(
            "write_" + d, d, TOTAL_N, INIT_N, BATCH, 1.0));
    }

    // ── 3. Mixed workload varying insert_frac on uniform data ──
    std::vector<double> fracs = {0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0};
    for (auto f : fracs) {
        std::cerr << "  mixed / uniform / frac=" << f << std::endl;
        results.push_back(run_scenario(
            "mixed_" + std::to_string((int)(f * 100)),
            "uniform", TOTAL_N, INIT_N, BATCH, f));
    }

    // ── 4. Tree evolution under inserts (uniform, detailed batches) ──
    std::cerr << "  tree-evolution / uniform" << std::endl;
    results.push_back(run_scenario(
        "tree_evolution_uniform", "uniform", TOTAL_N, INIT_N / 5, BATCH / 2, 1.0));

    // ── 5. Tree evolution under skewed inserts (lognormal) ──
    std::cerr << "  tree-evolution / lognormal" << std::endl;
    results.push_back(run_scenario(
        "tree_evolution_lognormal", "lognormal", TOTAL_N, INIT_N / 5, BATCH / 2, 1.0));

    // ── Write JSON output ──
    std::ostringstream oss;
    oss << "{\"scenarios\":[";
    for (size_t i = 0; i < results.size(); i++) {
        if (i > 0) oss << ",";
        write_scenario_json(oss, results[i]);
    }
    oss << "]}";

    // Write to file
    std::string outpath = "demo/data.json";
    std::ofstream outfile(outpath);
    if (!outfile.is_open()) {
        std::cerr << "Failed to open " << outpath << ", writing to stdout" << std::endl;
        std::cout << oss.str() << std::endl;
        return 1;
    }
    outfile << oss.str();
    outfile.close();
    std::cerr << "Wrote results to " << outpath << std::endl;

    return 0;
}
