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

服务器会在启动时构建一个 ALEX 索引，通过 `set_max_node_size(256)` 把每个 node 压到约 16 个 slots / fanout 32（纯粹为了前端展示更紧凑），然后 bulk-load 10 个均匀分布的键（10, 20, …, 100）。

### 3. 打开浏览器

访问 <http://localhost:8887/index.html>，页面会自动连接 `ws://localhost:8887/ws`，连接成功后顶部状态点变绿，并自动拉取一次初始树结构。

静态文件目录会自动探测：先找 `./live-demo/`，再找 `../live-demo/`，所以从项目根目录或 build 目录启动都可以。

## 功能

### Hero

首屏的 hero 区（英文）简介这个页面是一个连接 ALEX C++ 后端的实时可视化，说明你能在下面三个面板里看到什么（RMI tree / Gapped Array / Exponential Search）。

### 控制按钮

顶栏提供一组控制按钮 + 一个可选的查找键输入框：

- **Bulk Load** — 原地销毁并重建索引：先 bulk-load 32 个均匀 seed 键，然后再注入 240 个随机 insert 去触发 `split_downwards`，把树撑到「两层 Inner Node + 一层 Data Node」的典型形态，便于演示多层结构。
- **Insert 1 (Uniform)** — 从当前键范围（0.5×min .. 1.5×max）的均匀分布中抽一个随机键插入。
- **Insert 1 (Skew)** — 从近似 zipf（幂律，α=1.5）分布中抽一个随机键插入，用来制造模型预测误差，便于观察非零的指数搜索步骤。
- **Insert 50 (Uniform)** / **Insert 50 (Skew)** — 批量插入 50 个键，分别按均匀 / zipf 分布。只对最后一次 insert 渲染 Gapped Array + Exponential Search 痕迹，但 RMI Tree / 全局 stats 会反映 50 次插入后的最终状态。
- **Lookup** — 对输入框中的键执行点查；若输入框为空，则从现有键中随机挑一个。
- **Reset** — 销毁并重建索引，回到 10 键初始状态。

### 可视化面板

每次操作返回后，三个面板会同步刷新：

1. **RMI Tree** — 顶向下层次布局的 Canvas 树。Model 节点蓝边、Data 节点绿边，**两类节点都显示 `s=slope b=intercept`**（每个 inner 和 leaf 都有自己的线性模型），第三行分别是 `N children` / `num/cap fill%`。本次操作经过的 tree path（节点与边）以红色高亮。节点可点击 —— 选中的节点会用橙色虚线描边。底部 stats bar 显示 Model Nodes / Data Nodes / Total Keys / Tree Depth。
2. **Node Inspector** — 中间面板由当前选中的节点驱动（默认跟随最近一次操作的目标 Data Node）：
   - 选中 **Data Node** 时显示它的 `key_slots_` + `bitmap_` 可视化（filled 槽蓝色显示键值，gap 槽虚线；本次操作落点绿色发光，insert 的 shifted 槽橙色，模型预测位置紫色三角形）。顶部有一张 model card 显示它自己的 `pos = a·key + b`。Gapped Array 按需向后端发 `get_data_node` 拉取并做 per-tree 缓存。
   - 选中 **Model Node** 时显示它的 model card + 一列 bucket→child chips。chips 按 child coalesce（同一个 child 占的相邻 bucket range 合成一个 `#start-end` 标签），点击可跳到对应子节点继续查看。
3. **Exponential Search** — 横向位置条。紫色向下三角 = 模型预测位置，绿色三角 = 真实位置；每一次 doubling 以一条红色 bracket 绘出，bracket 依次变宽直到框住真实位置；模型误差为 0 时显示 "Direct Hit!"。箭头方向从 `actual_pos` 与 `predicted_pos` 的相对位置派生（而不是后端 per-step 的 `direction` 字段），这样无论 trace 记录的每一步方向如何，箭头都一定指向 actual 的那一边。面板高度随 step 数目动态伸缩（`min 110px`），不再像早期版本那样过高。

最底部还有一个全局 stats 条：`num_keys` / `num_inserts` / `num_lookups`。

### Detail of ALEX（嵌入的 walkthrough）

在主 demo 下面有一个 "Detail of ALEX" 区块，嵌入了原 `demo/` 目录下那个独立的交互式 walkthrough（gapped array、exponential search、adaptive RMI 三节），这样在看完实时后端演示后可以无缝继续阅读概念层的解释。

实现方式：

- 把 `demo/{index.html,style.css,app.js}` 原样复制到 `live-demo/detail/`（不做任何修改），保留原 `demo/` 目录不动。
- `live-demo/index.html` 在 `<main>` 下面加一个 `<section>` 放 `<iframe src="detail/index.html">`（同源，方便 JS 控制尺寸）。
- `app.js` 里有一小段 `setupDetailFrame()` 把 iframe 高度调成内部文档的 `scrollHeight`，这样父页面的滚动条能无缝穿过它，不会出现内嵌滚动条。它还会向 iframe 注入一条小覆盖样式 `#hero{min-height: <parent vh>px}; html,body{overflow:hidden}` —— 否则原 demo 里的 `#hero { min-height: 100vh }` 会在每次 iframe 扩张时跟着涨，形成正反馈循环；Chart.js 的 responsive canvas 也会把这个循环放大。覆盖完后 measure 只在若干固定延迟点做一次（不使用 live `ResizeObserver`），保证有界。

## 设计

### 后端（C++）

- **`server.cpp`** — 基于 Crow 的 HTTP + WebSocket 服务。
  - `CROW_CATCHALL_ROUTE` 处理静态文件（注意：不要用 `CROW_ROUTE(app, "/<path>")`，它会拦截 `/ws` 的 WebSocket upgrade）。同时会服务 `/detail/...` 的子路径，因为 "Detail of ALEX" iframe 的资源都放在 `live-demo/detail/` 下。
  - `CROW_WEBSOCKET_ROUTE(app, "/ws")` 处理命令。
  - 全局 `AlexState`（含 `alex::Alex<double,int>`、`AlexTracer`、`std::mt19937`、payload 计数器）由 `std::mutex` 保护 —— Crow 的 WebSocket handler 跑在 worker 线程上，共享状态必须加锁。
  - `AlexState::configure_index()` 里统一调 `index.set_max_node_size(kDemoMaxNodeSize /* 256 */)`，纯粹是为了把 data node 的 slot 数压到约 16 个、fanout 压到约 32，让前端视觉上能完整放下整条 gapped array。`init()` / `reset()` / `bulk_load_demo()` 都会在销毁重建后重新 apply 一次这个设置。
  - `bulk_load_demo()` 的策略：bulk_load 32 个 seed 键 → 再跑 240 次均匀插入。bulk_load 本身只会产出单层 inner（受 `max_fanout` 限制），所以用后续 insert 触发 `split_downwards` 来长出第二层 inner node。实测产出 ~3-5 个 model node + 34-41 个 data node + `tree_depth = 2`。
  - Reset 通过 placement new 原地销毁重建：`index.~alex_index_t(); new (&index) alex_index_t();`，然后调 `configure_index()` + `init()`。
- **`alex_trace.h`** — 纯只读的 tracer，不需要修改 ALEX 核心代码（ALEX 内部成员都是 public）：
  - `dump_tree()`：基于栈的 DFS 把整棵树扁平化成 `TreeSnapshot`（model nodes / data nodes / edges / depth）。每次调用会先 `reset_ids()` 再重新分配 id，所以「基于 id 查 node」的 helper 必须紧跟 `dump_tree()` 使用。
  - `read_gapped_array()`：按 `data_capacity_` 读 `key_slots_` 与 `bitmap_`，产出每个 slot 的 `{filled, key}`。
  - `get_data_node_by_id(node_id)`：在最近一次 `dump_tree()` 建立的 id 映射里反查一个 data node 指针再调用 `read_gapped_array()`。用于前端按需拉取「我刚点的那个 D#N」。
  - `trace_exp_search()`：复刻 ALEX 的指数搜索逻辑，记录每一步的 `bound`/`range_left`/`range_right`/`direction`。
  - `trace_lookup()` / `trace_insert()`：从根做 tree path traversal，再调用上面两个 helper，合并成一次完整的 trace。注意 `trace_lookup` 是手工遍历，不会增加 ALEX 内部的 `num_lookups` 计数。
- **WebSocket 协议**：请求 / 响应都是 JSON 对象，`action` 字段区分命令。
  - 请求 actions：
    - `get_tree` / `get_stats` / `reset`
    - `insert_uniform` / `insert_skew`（单次 insert，返回完整 trace）
    - `insert_many { count, mode: "uniform" | "skew" }`（批量 insert，只返回最后一次的 trace + 最终树快照；`count` clamp 到 `[1, 500]`）
    - `bulk_load`（重建演示用的多层树）
    - `lookup { key? }`
    - `get_data_node { node_id }`（按 id 拉 gapped array，用于点击 Data Node 后懒加载）
  - 响应 actions：`hello`、`tree`、`stats`、`reset_ok`、`bulk_load_ok`、`insert_result`、`insert_many_ok`、`lookup_result`、`data_node`、`error`。
  - `insert_result` / `insert_many_ok` / `lookup_result` 固定包含：`tree_path`、`data_node`（gapped array）、`exponential_search`、`tree`（新快照）、`stats`。

### 前端

- **`index.html`** — 语义化布局：top bar（branding + 状态点）、hero、控制面板、全局 stats bar、三个可视化面板（RMI Tree / Node Inspector / Exponential Search），最后是 "Detail of ALEX" 区块 + iframe。
- **`style.css`** — 复用 `demo/style.css` 中的 CSS 变量（`--bg-primary`、`--accent`、`--green`、`--red`、`--purple` 等）统一暗色主题。新增 `.hero` / `.detail-section` 样式（渐变 + glow），以及 `.mn-detail` / `.mn-children` / `.mn-child` 等 Model Node 详情面板的 chip 样式。
- **`app.js`** —
  - 自动连接 `ws://${location.host}/ws`，断开后重连；未连接时禁用所有控制按钮。
  - 树的渲染分为 `buildTreeLayout`（BFS 层次 + 居中，同时把每个 parent 的 edge 列表按 `bucket_id` 排序挂到 `nodeMap[parent_id].edges` 上，供 Model Node 面板画 bucket→child chips）和 `renderTree`（Canvas 绘制）。渲染同时填充 `nodeHitRects`，供 canvas click 事件做命中测试。Canvas 所有绘制都按 `window.devicePixelRatio` 缩放以在高 DPI 屏下保持清晰。
  - 选中状态：`selectedNodeId` 决定中间面板的内容；点击 canvas 节点会调 `selectNode(id)`，点空白处清空。如果当前没有手动选中，op result 返回时会自动把它指到这次操作命中的 Data Node。每次 `onTreeUpdate` 会清空 `dataNodeCache`，避免用到旧 snapshot 的 slot 数据。
  - Data Node 的 gapped array 是懒加载的：选中一个 Data Node 时如果缓存里没有，就发一个 `get_data_node` 请求，返回的 `data_node` action 再回填缓存并刷新面板。
  - 指数搜索的 arrow 方向直接从 `expSearch.actual_pos` 与 `expSearch.predicted_pos` 的相对位置派生，不再读 per-step 的 `direction` 字段 —— 这样任何 per-step 的微妙不一致都不会让箭头指反。
  - 刻意避免使用 `ctx.roundRect`（浏览器兼容性较差），统一用 `fillRect` / `strokeRect`。
  - `get_stats` 的响应包裹在 `{action:"stats", stats:{...}}` 里，UI 更新前需要先解包 `.stats`。
  - `setupDetailFrame()` 负责底部 "Detail of ALEX" iframe 的尺寸：`load` 时往 iframe 注入一条覆盖样式来锁 `#hero` 的 min-height，然后在 `[0, 150, 400, 900, 1800, 3200] ms` 这几个时刻各 measure 一次 `scrollHeight` 并写回 iframe `style.height`。不使用 `ResizeObserver`，以免和 iframe 内部 Chart.js 的 responsive canvas 形成尺寸反馈循环。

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
- `detail/index.html` / `detail/style.css` / `detail/app.js` — 底部 "Detail of ALEX" iframe 嵌入的静态 walkthrough，从 `../demo/` 原样复制而来（`demo/` 目录本身不动）
- `../CMakeLists.txt` — `live-demo-server` 和 `trace-test` 的构建规则
