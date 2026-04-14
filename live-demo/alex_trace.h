#pragma once

#include "alex.h"
#include <vector>
#include <string>
#include <cmath>
#include <unordered_map>
#include <algorithm>

namespace alex_trace {

struct ModelNodeInfo {
  int node_id;
  int level;
  double slope;
  double intercept;
  int num_children;
  int duplication_factor;
  std::vector<int> child_ids;
};

struct DataNodeInfo {
  int node_id;
  int level;
  double slope;
  double intercept;
  int num_keys;
  int data_capacity;
  double fill_ratio;
  int duplication_factor;
};

struct TreeEdge {
  int parent_id;
  int child_id;
  int bucket_id;
};

struct TreeSnapshot {
  std::vector<ModelNodeInfo> model_nodes;
  std::vector<DataNodeInfo> data_nodes;
  std::vector<TreeEdge> edges;
  int tree_depth;
};

struct GappedArraySlot {
  bool filled;
  double key;
};

struct GappedArrayInfo {
  int node_id;
  int capacity;
  int num_keys;
  double fill_ratio;
  std::vector<GappedArraySlot> slots;
};

struct ExpSearchStep {
  int bound;
  int range_left;
  int range_right;
  std::string direction;
};

struct ExpSearchTrace {
  int predicted_pos;
  int actual_pos;
  std::string direction;
  std::vector<ExpSearchStep> steps;
  int num_steps;
  int model_error;
};

struct TraversalPathEntry {
  int node_id;
  int bucket_id;
  int level;
  bool is_leaf;
};

struct OperationTrace {
  std::vector<TraversalPathEntry> tree_path;
  GappedArrayInfo data_node;
  ExpSearchTrace exponential_search;
  int insert_position;
  int num_shifts;
};

template <class T, class P>
class AlexTracer {
  using alex_type = alex::Alex<T, P>;
  using node_type = alex::AlexNode<T, P>;
  using model_node_type = typename alex_type::model_node_type;
  using data_node_type = typename alex_type::data_node_type;

  std::unordered_map<node_type*, int> node_id_map_;
  int next_id_ = 0;

  int get_or_assign_id(node_type* node) {
    auto it = node_id_map_.find(node);
    if (it != node_id_map_.end()) return it->second;
    int id = next_id_++;
    node_id_map_[node] = id;
    return id;
  }

 public:
  void reset_ids() {
    node_id_map_.clear();
    next_id_ = 0;
  }

  TreeSnapshot dump_tree(const alex_type& index) {
    reset_ids();
    TreeSnapshot snap;
    snap.tree_depth = 0;

    if (!index.root_node_) return snap;

    struct StackEntry {
      node_type* node;
      model_node_type* parent;
      int bucket_id;
    };
    std::vector<StackEntry> stack;
    stack.push_back({index.root_node_, nullptr, -1});

    while (!stack.empty()) {
      auto entry = stack.back();
      stack.pop_back();
      node_type* cur = entry.node;
      int cur_id = get_or_assign_id(cur);

      if (entry.parent) {
        int parent_id = get_or_assign_id(entry.parent);
        snap.edges.push_back({parent_id, cur_id, entry.bucket_id});
      }

      if (!cur->is_leaf_) {
        auto mnode = static_cast<model_node_type*>(cur);
        ModelNodeInfo info;
        info.node_id = cur_id;
        info.level = mnode->level_;
        info.slope = mnode->model_.a_;
        info.intercept = mnode->model_.b_;
        info.num_children = mnode->num_children_;
        info.duplication_factor = mnode->duplication_factor_;

        node_type* prev_child = nullptr;
        for (int i = mnode->num_children_ - 1; i >= 0; i--) {
          node_type* child = mnode->children_[i];
          int child_id = get_or_assign_id(child);
          info.child_ids.push_back(child_id);
          if (child != prev_child) {
            stack.push_back({child, mnode, i});
            prev_child = child;
          }
        }
        std::reverse(info.child_ids.begin(), info.child_ids.end());
        snap.model_nodes.push_back(info);
      } else {
        auto dnode = static_cast<data_node_type*>(cur);
        DataNodeInfo info;
        info.node_id = cur_id;
        info.level = dnode->level_;
        info.slope = dnode->model_.a_;
        info.intercept = dnode->model_.b_;
        info.num_keys = dnode->num_keys_;
        info.data_capacity = dnode->data_capacity_;
        info.fill_ratio = (dnode->data_capacity_ > 0)
                              ? static_cast<double>(dnode->num_keys_) / dnode->data_capacity_
                              : 0.0;
        info.duplication_factor = dnode->duplication_factor_;
        snap.data_nodes.push_back(info);
        if (dnode->level_ > snap.tree_depth) snap.tree_depth = dnode->level_;
      }
    }
    return snap;
  }

  // Fetch gapped array for a data node by the id assigned in the most recent
  // dump_tree. Returns empty-capacity info when the id is unknown or refers to
  // a model node. Callers are expected to have just called dump_tree.
  GappedArrayInfo get_data_node_by_id(int node_id) {
    GappedArrayInfo info;
    info.node_id = node_id;
    info.capacity = 0;
    info.num_keys = 0;
    info.fill_ratio = 0.0;
    for (auto& kv : node_id_map_) {
      if (kv.second == node_id && kv.first && kv.first->is_leaf_) {
        return read_gapped_array(static_cast<data_node_type*>(kv.first), node_id);
      }
    }
    return info;
  }

  GappedArrayInfo read_gapped_array(data_node_type* dnode, int node_id = -1) {
    GappedArrayInfo info;
    info.node_id = (node_id >= 0) ? node_id : get_or_assign_id(dnode);
    info.capacity = dnode->data_capacity_;
    info.num_keys = dnode->num_keys_;
    info.fill_ratio = (dnode->data_capacity_ > 0)
                          ? static_cast<double>(dnode->num_keys_) / dnode->data_capacity_
                          : 0.0;
    info.slots.resize(dnode->data_capacity_);
    for (int i = 0; i < dnode->data_capacity_; i++) {
      info.slots[i].filled = dnode->check_exists(i);
      info.slots[i].key = static_cast<double>(dnode->key_slots_[i]);
    }
    return info;
  }

  ExpSearchTrace trace_exp_search(data_node_type* dnode, const T& key) {
    ExpSearchTrace trace;
    int predicted_pos = dnode->model_.predict(key);
    predicted_pos = std::max<int>(std::min<int>(predicted_pos, dnode->data_capacity_ - 1), 0);
    trace.predicted_pos = predicted_pos;

    int m = predicted_pos;
    int bound = 1;
    int l, r;

    if (dnode->key_slots_[m] > key) {
      trace.direction = "left";
      int size = m;
      while (bound < size && dnode->key_slots_[m - bound] > key) {
        ExpSearchStep step;
        step.bound = bound;
        step.range_left = m - bound;
        step.range_right = m;
        step.direction = "left";
        trace.steps.push_back(step);
        bound *= 2;
      }
      l = m - std::min<int>(bound, size);
      r = m - bound / 2;
    } else {
      trace.direction = "right";
      int size = dnode->data_capacity_ - m;
      while (bound < size && dnode->key_slots_[m + bound] <= key) {
        ExpSearchStep step;
        step.bound = bound;
        step.range_left = m;
        step.range_right = m + bound;
        step.direction = "right";
        trace.steps.push_back(step);
        bound *= 2;
      }
      l = m + bound / 2;
      r = m + std::min<int>(bound, size);
    }

    while (l < r) {
      int mid = l + (r - l) / 2;
      if (dnode->key_slots_[mid] <= key) {
        l = mid + 1;
      } else {
        r = mid;
      }
    }
    int upper_bound_pos = l;
    int actual_pos = upper_bound_pos - 1;
    if (actual_pos >= 0 && dnode->check_exists(actual_pos) &&
        dnode->key_slots_[actual_pos] == key) {
      trace.actual_pos = actual_pos;
    } else {
      actual_pos = upper_bound_pos;
      while (actual_pos < dnode->data_capacity_ && !dnode->check_exists(actual_pos)) {
        actual_pos++;
      }
      trace.actual_pos = (actual_pos < dnode->data_capacity_) ? actual_pos : upper_bound_pos;
    }

    trace.num_steps = static_cast<int>(trace.steps.size());
    trace.model_error = std::abs(trace.predicted_pos - trace.actual_pos);
    return trace;
  }

  OperationTrace trace_lookup(alex_type& index, const T& key) {
    OperationTrace result;
    result.num_shifts = 0;
    result.insert_position = -1;

    reset_ids();
    dump_tree(index);

    node_type* cur = index.root_node_;
    while (cur && !cur->is_leaf_) {
      auto mnode = static_cast<model_node_type*>(cur);
      int bucket = mnode->model_.predict(key);
      bucket = std::max<int>(std::min<int>(bucket, mnode->num_children_ - 1), 0);
      TraversalPathEntry entry;
      entry.node_id = get_or_assign_id(mnode);
      entry.bucket_id = bucket;
      entry.level = mnode->level_;
      entry.is_leaf = false;
      result.tree_path.push_back(entry);
      cur = mnode->children_[bucket];
    }

    if (cur && cur->is_leaf_) {
      auto dnode = static_cast<data_node_type*>(cur);
      int dnode_id = get_or_assign_id(dnode);
      TraversalPathEntry entry;
      entry.node_id = dnode_id;
      entry.bucket_id = -1;
      entry.level = dnode->level_;
      entry.is_leaf = true;
      result.tree_path.push_back(entry);

      result.exponential_search = trace_exp_search(dnode, key);
      result.data_node = read_gapped_array(dnode, dnode_id);
    }
    return result;
  }

  OperationTrace trace_insert(alex_type& index, const T& key, const P& payload) {
    OperationTrace result;
    result.num_shifts = 0;
    result.insert_position = -1;

    reset_ids();
    dump_tree(index);

    node_type* cur = index.root_node_;
    while (cur && !cur->is_leaf_) {
      auto mnode = static_cast<model_node_type*>(cur);
      int bucket = mnode->model_.predict(key);
      bucket = std::max<int>(std::min<int>(bucket, mnode->num_children_ - 1), 0);
      TraversalPathEntry entry;
      entry.node_id = get_or_assign_id(mnode);
      entry.bucket_id = bucket;
      entry.level = mnode->level_;
      entry.is_leaf = false;
      result.tree_path.push_back(entry);
      cur = mnode->children_[bucket];
    }

    data_node_type* dnode = nullptr;
    int dnode_id = -1;
    if (cur && cur->is_leaf_) {
      dnode = static_cast<data_node_type*>(cur);
      dnode_id = get_or_assign_id(dnode);
      TraversalPathEntry entry;
      entry.node_id = dnode_id;
      entry.bucket_id = -1;
      entry.level = dnode->level_;
      entry.is_leaf = true;
      result.tree_path.push_back(entry);

      result.exponential_search = trace_exp_search(dnode, key);
    }

    long long shifts_before = 0;
    if (dnode) shifts_before = dnode->num_shifts_;

    auto insert_result = index.insert(key, payload);
    result.insert_position = insert_result.first.cur_idx_;

    reset_ids();
    dump_tree(index);

    if (dnode) {
      result.num_shifts = static_cast<int>(dnode->num_shifts_ - shifts_before);
      result.data_node = read_gapped_array(dnode, dnode_id);
    } else {
      auto leaf = index.get_leaf(key);
      if (leaf) {
        dnode_id = get_or_assign_id(leaf);
        result.data_node = read_gapped_array(leaf, dnode_id);
      }
    }

    return result;
  }
};

}  // namespace alex_trace
