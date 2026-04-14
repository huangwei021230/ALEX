# ALEX Live Demo

一个交互式的 WebSocket 可视化演示，用来观察 ALEX（Adaptive Learned Index）在单次插入 / 查找操作中的内部状态变化：RMI 树结构、目标数据节点的 gapped array、以及指数搜索过程。

## 运行方式

### 1. 编译

从项目根目录运行：

```bash
bash build.sh
```

该脚本会通过 CMake FetchContent 拉取 Crow（HTTP/WebSocket）、standalone Asio、nlohmann/json 依赖，并编译出 `build/live-demo-server`（以及原本的 `example`、`benchmark`、`test_alex`）。首次 configure 需要联网。

### 2. 启动服务器

从项目根目录或 `build/` 目录下运行：

```bash
./build/live-demo-server
```

启动后会打印：

```
Listening on http://localhost:8887
```

服务器会在启动时构建一个 ALEX 索引并 bulk-load 10 个均匀分布的键（10, 20, …, 100）。

### 3. 打开浏览器

访问 <http://localhost:8887/index.html>，页面会自动连接 `ws://localhost:8887/ws`，连接成功后顶部状态点变绿，并自动拉取一次初始树结构。

静态文件目录会自动探测：先找 `./live-demo/`，再找 `../live-demo/`，所以从项目根目录或 build 目录启动都可以。

## 功能

顶栏提供四个控制按钮 + 一个可选的查找键输入框：

- **Insert Uniform** — 从当前键范围（0.5×min .. 1.5×max）的均匀分布中抽一个随机键插入。
- **Insert Skew** — 从近似 zipf（幂律，α=1.5）分布中抽一个随机键插入，用来制造模型预测误差，便于观察非零的指数搜索步骤。
- **Lookup** — 对输入框中的键执行点查；若输入框为空，则从现有键中随机挑一个。
- **Reset** — 销毁并重建索引，回到 10 键初始状态。

每次操作返回后，三个面板会同步刷新：

1. **RMI Tree** — 顶向下层次布局的 Canvas 树。Model 节点蓝边并显示 `slope`/`intercept`，data 节点绿边并显示 `num_keys` 和 `fill ratio`。本次操作经过的 tree path（节点与边）以红色高亮。底部 stats bar 显示 Model Nodes / Data Nodes / Total Keys / Tree Depth。
2. **Gapped Array** — 被命中的数据节点的 `key_slots_` + `bitmap_` 可视化：filled 槽蓝色背景显示键值，gap 槽虚线边框；本次操作落点绿色发光；insert 的 shifted 槽橙色；模型预测位置用紫色三角形标注。底部显示 capacity / filled / fill% / shifts。面板标题动态显示所命中的数据节点 ID。
3. **Exponential Search** — 横向位置条。紫色向下三角 = 模型预测位置，绿色三角 = 真实位置；每一次指数 doubling 作为一个带方向箭头的红色 bracket 绘出，bracket 依次变宽直到框住真实位置；模型误差为 0 时显示 “Direct Hit!”。Stats 显示 predicted / actual / steps / model error。

最底部还有一个全局 stats 条：`num_keys` / `num_inserts` / `num_lookups`。

## 设计

### 后端（C++）

- **`server.cpp`** — 基于 Crow 的 HTTP + WebSocket 服务。
  - `CROW_CATCHALL_ROUTE` 处理静态文件（注意：不要用 `CROW_ROUTE(app, "/<path>")`，它会拦截 `/ws` 的 WebSocket upgrade）。
  - `CROW_WEBSOCKET_ROUTE(app, "/ws")` 处理命令。
  - 全局 `AlexState`（含 `alex::Alex<double,int>`、`AlexTracer`、`std::mt19937`、payload 计数器）由 `std::mutex` 保护 —— Crow 的 WebSocket handler 跑在 worker 线程上，共享状态必须加锁。
  - Reset 通过 placement new 原地销毁重建：`index.~alex_index_t(); new (&index) alex_index_t();`，然后重新 bulk_load。
- **`alex_trace.h`** — 纯只读的 tracer，不需要修改 ALEX 核心代码（ALEX 内部成员都是 public）：
  - `dump_tree()`：基于栈的 DFS 把整棵树扁平化成 `TreeSnapshot`（model nodes / data nodes / edges / depth）。
  - `read_gapped_array()`：按 `data_capacity_` 读 `key_slots_` 与 `bitmap_`，产出每个 slot 的 `{filled, key}`。
  - `trace_exp_search()`：复刻 ALEX 的指数搜索逻辑，记录每一步的 `bound`/`range_left`/`range_right`/`direction`。
  - `trace_lookup()` / `trace_insert()`：从根做 tree path traversal，再调用上面两个 helper，合并成一次完整的 trace。注意 `trace_lookup` 是手工遍历，不会增加 ALEX 内部的 `num_lookups` 计数。
- **WebSocket 协议**：请求 / 响应都是 JSON 对象，`action` 字段区分命令。
  - 请求 actions：`get_tree`、`get_stats`、`reset`、`insert_uniform`、`insert_skew`、`lookup`（可选 `key`）。
  - 响应 actions：`hello`、`tree`、`stats`、`reset_ok`、`insert_result`、`lookup_result`、`error`。
  - `insert_result` / `lookup_result` 固定包含：`tree_path`、`data_node`（gapped array）、`exponential_search`、`tree`（新快照）、`stats`。

### 前端

- **`index.html`** — 语义化布局：top bar（branding + 状态点）、控制面板、三个可视化面板、全局 stats bar。
- **`style.css`** — 复用 `demo/style.css` 中的 CSS 变量（`--bg-primary`、`--accent`、`--green`、`--red`、`--purple` 等）统一暗色主题。
- **`app.js`** —
  - 自动连接 `ws://${location.host}/ws`，断开后重连；未连接时禁用所有控制按钮。
  - 树的渲染分为 `buildTreeLayout`（BFS 层次 + 居中）和 `renderTree`（Canvas 绘制），便于 `resize` 时重绘而无需重新解析。Canvas 所有绘制都按 `window.devicePixelRatio` 缩放以在高 DPI 屏下保持清晰。
  - 刻意避免使用 `ctx.roundRect`（浏览器兼容性较差），统一用 `fillRect` / `strokeRect`。
  - `get_stats` 的响应包裹在 `{action:"stats", stats:{...}}` 里，UI 更新前需要先解包 `.stats`。

### 依赖

通过 CMake FetchContent 拉取，落在 `build/_deps/`（已被 `.gitignore` 忽略）：

| 依赖 | 版本 | 用途 |
| --- | --- | --- |
| standalone Asio | 1.28.0 | Crow 的网络后端（未安装 Boost 时必需） |
| Crow | 1.2.0 | HTTP + WebSocket 服务，需要 C++17 |
| nlohmann/json | 3.11.3 | JSON 序列化 |

`live-demo-server` 目标通过 `target_compile_features(... PRIVATE cxx_std_17)` 单独启用 C++17，项目其余部分保持 C++14。

## 相关文件

- `server.cpp` — WebSocket 服务与命令分发
- `alex_trace.h` — 只读 tracer
- `trace_test.cpp` — `trace-test` 可执行文件，脱离浏览器验证 tracer
- `index.html` / `style.css` / `app.js` — 前端
- `../CMakeLists.txt` — `live-demo-server` 和 `trace-test` 的构建规则
