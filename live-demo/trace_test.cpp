#include "alex_trace.h"
#include <iostream>
#include <iomanip>
#include <vector>
#include <algorithm>

using AlexIndex = alex::Alex<double, int>;

void print_tree(const alex_trace::TreeSnapshot& snap) {
  std::cout << "=== Tree Snapshot ===" << std::endl;
  std::cout << "Tree depth: " << snap.tree_depth << std::endl;
  std::cout << "Model nodes: " << snap.model_nodes.size() << std::endl;
  for (const auto& mn : snap.model_nodes) {
    std::cout << "  ModelNode #" << mn.node_id
              << " level=" << mn.level
              << " slope=" << mn.slope
              << " intercept=" << mn.intercept
              << " children=" << mn.num_children << std::endl;
  }
  std::cout << "Data nodes: " << snap.data_nodes.size() << std::endl;
  for (const auto& dn : snap.data_nodes) {
    std::cout << "  DataNode #" << dn.node_id
              << " level=" << dn.level
              << " keys=" << dn.num_keys
              << " capacity=" << dn.data_capacity
              << " fill=" << std::fixed << std::setprecision(2)
              << (dn.fill_ratio * 100) << "%"
              << " slope=" << dn.slope
              << " intercept=" << dn.intercept << std::endl;
  }
  std::cout << "Edges: " << snap.edges.size() << std::endl;
  for (const auto& e : snap.edges) {
    std::cout << "  " << e.parent_id << " --[bucket " << e.bucket_id << "]--> " << e.child_id << std::endl;
  }
  std::cout << std::endl;
}

void print_gapped_array(const alex_trace::GappedArrayInfo& ga) {
  std::cout << "=== Gapped Array (Node #" << ga.node_id << ") ===" << std::endl;
  std::cout << "Capacity: " << ga.capacity << ", Keys: " << ga.num_keys
            << ", Fill: " << std::fixed << std::setprecision(1)
            << (ga.fill_ratio * 100) << "%" << std::endl;
  std::cout << "Slots: [";
  for (int i = 0; i < static_cast<int>(ga.slots.size()); i++) {
    if (i > 0) std::cout << ", ";
    if (ga.slots[i].filled) {
      std::cout << ga.slots[i].key;
    } else {
      std::cout << "_";
    }
  }
  std::cout << "]" << std::endl << std::endl;
}

void print_exp_search(const alex_trace::ExpSearchTrace& es) {
  std::cout << "=== Exponential Search ===" << std::endl;
  std::cout << "Predicted pos: " << es.predicted_pos
            << ", Actual pos: " << es.actual_pos
            << ", Direction: " << es.direction
            << ", Steps: " << es.num_steps
            << ", Model error: " << es.model_error << std::endl;
  if (es.model_error == 0) {
    std::cout << "*** Direct Hit! ***" << std::endl;
  }
  for (int i = 0; i < static_cast<int>(es.steps.size()); i++) {
    const auto& s = es.steps[i];
    std::cout << "  Step " << i << ": bound=" << s.bound
              << " range=[" << s.range_left << ", " << s.range_right << "]"
              << " dir=" << s.direction << std::endl;
  }
  std::cout << std::endl;
}

void print_operation_trace(const alex_trace::OperationTrace& op, const std::string& label) {
  std::cout << "##############################" << std::endl;
  std::cout << "# " << label << std::endl;
  std::cout << "##############################" << std::endl;
  std::cout << "Tree path: ";
  for (const auto& tp : op.tree_path) {
    std::cout << (tp.is_leaf ? "D" : "M") << "#" << tp.node_id;
    if (tp.bucket_id >= 0) std::cout << "[" << tp.bucket_id << "]";
    std::cout << " -> ";
  }
  std::cout << "END" << std::endl;
  if (op.insert_position >= 0) {
    std::cout << "Insert position: " << op.insert_position
              << ", Shifts: " << op.num_shifts << std::endl;
  }
  std::cout << std::endl;
  print_exp_search(op.exponential_search);
  print_gapped_array(op.data_node);
}

int main() {
  AlexIndex index;

  std::vector<std::pair<double, int>> data;
  for (int i = 1; i <= 10; i++) {
    data.push_back({static_cast<double>(i * 10), i});
  }
  std::sort(data.begin(), data.end());
  index.bulk_load(data.data(), static_cast<int>(data.size()));

  std::cout << "Bulk-loaded 10 keys: 10, 20, ..., 100" << std::endl << std::endl;

  alex_trace::AlexTracer<double, int> tracer;

  auto tree = tracer.dump_tree(index);
  print_tree(tree);

  auto lookup_trace = tracer.trace_lookup(index, 50.0);
  print_operation_trace(lookup_trace, "LOOKUP key=50");

  auto insert_trace = tracer.trace_insert(index, 55.0, 55);
  print_operation_trace(insert_trace, "INSERT key=55");

  auto lookup_trace2 = tracer.trace_lookup(index, 55.0);
  print_operation_trace(lookup_trace2, "LOOKUP key=55 (after insert)");

  std::cout << "=== Final Tree ===" << std::endl;
  auto final_tree = tracer.dump_tree(index);
  print_tree(final_tree);

  std::cout << "Trace test PASSED" << std::endl;
  return 0;
}
