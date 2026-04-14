(function () {
    'use strict';

    var statusDot = document.getElementById('status-dot');
    var statusText = document.getElementById('status-text');
    var btnBulkLoad = document.getElementById('btn-bulk-load');
    var btnInsertUniform = document.getElementById('btn-insert-uniform');
    var btnInsertSkew = document.getElementById('btn-insert-skew');
    var btnInsertManyUniform = document.getElementById('btn-insert-many-uniform');
    var btnInsertManySkew = document.getElementById('btn-insert-many-skew');
    var btnLookup = document.getElementById('btn-lookup');
    var btnReset = document.getElementById('btn-reset');
    var lookupKeyInput = document.getElementById('lookup-key');
    var globalStatsEl = document.getElementById('global-stats');
    var treeCanvas = document.getElementById('canvas-tree');
    var treeCtx = treeCanvas.getContext('2d');
    var treePanelTitle = document.getElementById('tree-panel-title');
    var treeStatsEl = document.getElementById('tree-stats');
    var arrayPanelTitle = document.getElementById('array-panel-title');
    var arrayPanelSubtitle = document.getElementById('array-panel-subtitle');
    var arrayPanelBody = document.getElementById('array-panel-body');
    var arrayStatsEl = document.getElementById('array-stats');
    var searchCanvas = document.getElementById('canvas-search');
    var searchCtx = searchCanvas.getContext('2d');
    var searchPanelTitle = document.getElementById('search-panel-title');
    var searchStatsEl = document.getElementById('search-stats');

    var ws = null;
    var reconnectTimer = null;
    var currentTree = null;
    var currentTreePath = null;
    var currentLayout = null;
    var currentOpInfo = null;        // highlights from last operation (insert/lookup)
    var currentOpDataNodeId = -1;    // data node id that the last op touched
    var currentExpSearch = null;
    var currentExpCapacity = 0;

    // What's currently shown in the middle panel. Either a data node (gapped
    // array) or a model node (child pointer list). Starts as the op target.
    var selectedNodeId = -1;
    // Cache of fetched data-node gapped arrays keyed by node_id. Invalidated
    // on every tree update.
    var dataNodeCache = {};

    // ===== Connection =====

    function setConnected(connected) {
        if (connected) {
            statusDot.classList.add('connected');
            statusText.textContent = 'Connected';
        } else {
            statusDot.classList.remove('connected');
            statusText.textContent = 'Disconnected';
        }
        btnBulkLoad.disabled = !connected;
        btnInsertUniform.disabled = !connected;
        btnInsertSkew.disabled = !connected;
        btnInsertManyUniform.disabled = !connected;
        btnInsertManySkew.disabled = !connected;
        btnLookup.disabled = !connected;
        btnReset.disabled = !connected;
    }

    function connect() {
        if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
        var protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        var url = protocol + '//' + location.host + '/ws';
        ws = new WebSocket(url);

        ws.onopen = function () {
            console.log('[WS] Connected');
            setConnected(true);
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
            send({ action: 'get_tree' });
        };
        ws.onclose = function () {
            console.log('[WS] Disconnected');
            setConnected(false);
            scheduleReconnect();
        };
        ws.onerror = function (e) { console.error('[WS] Error', e); };
        ws.onmessage = function (evt) {
            var data;
            try { data = JSON.parse(evt.data); } catch (err) { console.warn('[WS] Non-JSON:', evt.data); return; }
            console.log('[WS] Received:', data);
            handleMessage(data);
        };
    }

    function scheduleReconnect() {
        if (!reconnectTimer) {
            reconnectTimer = setTimeout(function () { reconnectTimer = null; connect(); }, 2000);
        }
    }

    function send(obj) {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    }

    // ===== Stats =====

    function updateGlobalStats(stats) {
        if (!stats) return;
        globalStatsEl.innerHTML =
            '<span>Keys: <strong>' + stats.num_keys + '</strong></span>' +
            '<span>Inserts: <strong>' + stats.num_inserts + '</strong></span>' +
            '<span>Lookups: <strong>' + stats.num_lookups + '</strong></span>';
    }

    // ===== Tree Visualization =====

    var NODE_W = 120;
    var NODE_H = 56;
    var LEVEL_GAP = 60;
    var NODE_GAP = 14;

    // Populated by renderTree so click handlers can hit-test canvas coords.
    var nodeHitRects = [];

    function buildTreeLayout(tree) {
        if (!tree) return null;

        var nodeMap = {};
        var childrenMap = {};
        var rootId = null;

        var i, mn, dn, e;
        for (i = 0; i < tree.model_nodes.length; i++) {
            mn = tree.model_nodes[i];
            nodeMap[mn.node_id] = { id: mn.node_id, type: 'model', level: mn.level, slope: mn.slope, intercept: mn.intercept, num_children: mn.num_children, dup: mn.duplication_factor };
            childrenMap[mn.node_id] = [];
        }
        for (i = 0; i < tree.data_nodes.length; i++) {
            dn = tree.data_nodes[i];
            nodeMap[dn.node_id] = { id: dn.node_id, type: 'data', level: dn.level, num_keys: dn.num_keys, capacity: dn.data_capacity, fill_ratio: dn.fill_ratio, slope: dn.slope, intercept: dn.intercept, dup: dn.duplication_factor };
        }

        var childSet = {};
        var edgesByParent = {};
        for (i = 0; i < tree.edges.length; i++) {
            e = tree.edges[i];
            if (!childrenMap[e.parent_id]) childrenMap[e.parent_id] = [];
            if (!edgesByParent[e.parent_id]) edgesByParent[e.parent_id] = [];
            edgesByParent[e.parent_id].push(e);
            if (!childSet[e.child_id]) {
                childrenMap[e.parent_id].push(e.child_id);
                childSet[e.child_id] = true;
            }
        }
        // Attach per-parent edges (sorted by bucket_id) to model-node entries
        // so the detail panel can enumerate children with their bucket ranges.
        var parentIds = Object.keys(edgesByParent);
        for (i = 0; i < parentIds.length; i++) {
            var pid = parseInt(parentIds[i]);
            if (nodeMap[pid]) {
                nodeMap[pid].edges = edgesByParent[pid].slice().sort(function (a, b) {
                    return a.bucket_id - b.bucket_id;
                });
            }
        }

        // Find root: node with no incoming edge
        var allIds = Object.keys(nodeMap);
        for (i = 0; i < allIds.length; i++) {
            if (!childSet[allIds[i]]) { rootId = parseInt(allIds[i]); break; }
        }
        if (rootId === null && allIds.length > 0) rootId = parseInt(allIds[0]);

        // BFS to assign positions
        var levels = {};
        var queue = [rootId];
        var visited = {};
        visited[rootId] = true;

        while (queue.length > 0) {
            var nid = queue.shift();
            var node = nodeMap[nid];
            if (!node) continue;
            var lvl = node.level;
            if (!levels[lvl]) levels[lvl] = [];
            levels[lvl].push(nid);
            var children = childrenMap[nid] || [];
            for (i = 0; i < children.length; i++) {
                if (!visited[children[i]]) {
                    visited[children[i]] = true;
                    queue.push(children[i]);
                }
            }
        }

        // Compute positions
        var positions = {};
        var levelKeys = Object.keys(levels).map(Number).sort(function (a, b) { return a - b; });
        var maxWidth = 0;
        for (i = 0; i < levelKeys.length; i++) {
            var w = levels[levelKeys[i]].length * (NODE_W + NODE_GAP) - NODE_GAP;
            if (w > maxWidth) maxWidth = w;
        }

        var totalHeight = levelKeys.length * (NODE_H + LEVEL_GAP) - LEVEL_GAP;

        for (i = 0; i < levelKeys.length; i++) {
            var lk = levelKeys[i];
            var nodes = levels[lk];
            var rowWidth = nodes.length * (NODE_W + NODE_GAP) - NODE_GAP;
            var startX = (maxWidth - rowWidth) / 2;
            for (var j = 0; j < nodes.length; j++) {
                positions[nodes[j]] = {
                    x: startX + j * (NODE_W + NODE_GAP) + NODE_W / 2,
                    y: i * (NODE_H + LEVEL_GAP) + NODE_H / 2
                };
            }
        }

        return {
            nodeMap: nodeMap,
            childrenMap: childrenMap,
            positions: positions,
            rootId: rootId,
            width: Math.max(maxWidth, NODE_W),
            height: Math.max(totalHeight, NODE_H),
            edges: tree.edges
        };
    }

    function renderTree(layout, treePath) {
        nodeHitRects = [];
        if (!layout) return;

        var dpr = window.devicePixelRatio || 1;
        var container = treeCanvas.parentElement;
        var cw = container.clientWidth - 2;
        var desiredH = layout.height + 40;
        var minH = 200;
        var ch = Math.max(desiredH, minH);

        treeCanvas.style.width = cw + 'px';
        treeCanvas.style.height = ch + 'px';
        treeCanvas.width = cw * dpr;
        treeCanvas.height = ch * dpr;
        treeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

        treeCtx.clearRect(0, 0, cw, ch);

        // Compute scale and offset to center the tree
        var padX = 20, padY = 20;
        var scaleX = (cw - 2 * padX) / layout.width;
        var scaleY = (ch - 2 * padY) / layout.height;
        var scale = Math.min(scaleX, scaleY, 1.5);
        var offX = (cw - layout.width * scale) / 2;
        var offY = padY;

        function tx(x) { return offX + x * scale; }
        function ty(y) { return offY + y * scale; }

        // Build path set for highlighting
        var pathNodeIds = {};
        var pathEdgeSet = {};
        if (treePath && treePath.length > 0) {
            for (var p = 0; p < treePath.length; p++) {
                pathNodeIds[treePath[p].node_id] = true;
                if (p > 0) {
                    var edgeKey = treePath[p - 1].node_id + '->' + treePath[p].node_id;
                    pathEdgeSet[edgeKey] = true;
                }
            }
        }

        // Draw edges
        var edges = layout.edges;
        var nw2 = NODE_W * scale / 2;
        var nh2 = NODE_H * scale / 2;
        for (var i = 0; i < edges.length; i++) {
            var e = edges[i];
            var pPos = layout.positions[e.parent_id];
            var cPos = layout.positions[e.child_id];
            if (!pPos || !cPos) continue;

            var ek = e.parent_id + '->' + e.child_id;
            var isHighlight = !!pathEdgeSet[ek];

            treeCtx.beginPath();
            treeCtx.moveTo(tx(pPos.x), ty(pPos.y) + nh2);
            treeCtx.lineTo(tx(cPos.x), ty(cPos.y) - nh2);
            treeCtx.strokeStyle = isHighlight ? '#ef4444' : '#334155';
            treeCtx.lineWidth = isHighlight ? 2.5 : 1.2;
            treeCtx.stroke();
        }

        // If single-node tree (no edges), the root is the only node
        var allNodeIds = Object.keys(layout.nodeMap);
        for (var ni = 0; ni < allNodeIds.length; ni++) {
            var nid = parseInt(allNodeIds[ni]);
            var node = layout.nodeMap[nid];
            var pos = layout.positions[nid];
            if (!pos) continue;

            var isPath = !!pathNodeIds[nid];
            var isSelected = (nid === selectedNodeId);
            var cx = tx(pos.x);
            var cy = ty(pos.y);
            var hw = NODE_W * scale / 2;
            var hh = NODE_H * scale / 2;
            var r = 6 * scale;

            nodeHitRects.push({
                node_id: nid,
                type: node.type,
                x: cx - hw,
                y: cy - hh,
                w: hw * 2,
                h: hh * 2,
            });

            // Node background
            treeCtx.beginPath();
            treeCtx.moveTo(cx - hw + r, cy - hh);
            treeCtx.arcTo(cx + hw, cy - hh, cx + hw, cy + hh, r);
            treeCtx.arcTo(cx + hw, cy + hh, cx - hw, cy + hh, r);
            treeCtx.arcTo(cx - hw, cy + hh, cx - hw, cy - hh, r);
            treeCtx.arcTo(cx - hw, cy - hh, cx + hw, cy - hh, r);
            treeCtx.closePath();

            if (node.type === 'model') {
                treeCtx.fillStyle = isPath ? '#1e40af' : '#1e293b';
            } else {
                treeCtx.fillStyle = isPath ? '#065f46' : '#1e293b';
            }
            treeCtx.fill();

            // Node border
            if (isPath) {
                treeCtx.strokeStyle = '#ef4444';
                treeCtx.lineWidth = 2.5;
            } else if (node.type === 'model') {
                treeCtx.strokeStyle = '#3b82f6';
                treeCtx.lineWidth = 1.5;
            } else {
                treeCtx.strokeStyle = '#10b981';
                treeCtx.lineWidth = 1.5;
            }
            treeCtx.stroke();

            // Red glow for path nodes
            if (isPath) {
                treeCtx.shadowColor = 'rgba(239, 68, 68, 0.5)';
                treeCtx.shadowBlur = 8;
                treeCtx.stroke();
                treeCtx.shadowColor = 'transparent';
                treeCtx.shadowBlur = 0;
            }

            // Selection ring (drawn on top of the colored border)
            if (isSelected) {
                treeCtx.strokeStyle = '#f59e0b';
                treeCtx.lineWidth = 2;
                treeCtx.setLineDash([4, 3]);
                treeCtx.strokeRect(cx - hw - 3, cy - hh - 3, hw * 2 + 6, hh * 2 + 6);
                treeCtx.setLineDash([]);
            }

            // Node text — both model and data nodes get a slope/intercept line
            var fontSize = Math.max(9, Math.min(12, 12 * scale));
            var smallFont = (fontSize - 1);
            treeCtx.textAlign = 'center';
            treeCtx.textBaseline = 'middle';

            var headColor = node.type === 'model' ? '#60a5fa' : '#34d399';
            var headLabel = (node.type === 'model' ? 'M#' : 'D#') + nid;

            treeCtx.font = '700 ' + fontSize + 'px Inter, sans-serif';
            treeCtx.fillStyle = headColor;
            treeCtx.fillText(headLabel, cx, cy - fontSize * 1.0);

            treeCtx.font = smallFont + 'px Inter, sans-serif';
            treeCtx.fillStyle = '#cbd5e1';
            var slopeStr = formatSlope(node.slope);
            var intStr = formatIntercept(node.intercept);
            treeCtx.fillText('s=' + slopeStr + ' b=' + intStr, cx, cy);

            treeCtx.fillStyle = '#9ca3af';
            if (node.type === 'model') {
                treeCtx.fillText(node.num_children + ' children', cx, cy + fontSize * 1.0);
            } else {
                var fillPct = (node.fill_ratio * 100).toFixed(0);
                treeCtx.fillText(node.num_keys + '/' + node.capacity + '  ' + fillPct + '%', cx, cy + fontSize * 1.0);
            }
        }
    }

    function formatSlope(v) {
        if (typeof v !== 'number' || !isFinite(v)) return '-';
        var a = Math.abs(v);
        if (a === 0) return '0';
        if (a >= 100 || a < 0.01) return v.toExponential(1);
        return v.toFixed(a >= 1 ? 2 : 3);
    }

    function formatIntercept(v) {
        if (typeof v !== 'number' || !isFinite(v)) return '-';
        var a = Math.abs(v);
        if (a >= 1e5 || (a < 0.01 && a !== 0)) return v.toExponential(1);
        return v.toFixed(1);
    }

    function updateTreeStats(tree) {
        if (!tree) { treeStatsEl.innerHTML = ''; return; }
        var numModel = tree.model_nodes.length;
        var numData = tree.data_nodes.length;
        var totalKeys = 0;
        for (var i = 0; i < tree.data_nodes.length; i++) totalKeys += tree.data_nodes[i].num_keys;
        treeStatsEl.innerHTML =
            '<span>Model Nodes: <strong>' + numModel + '</strong></span>' +
            '<span>Data Nodes: <strong>' + numData + '</strong></span>' +
            '<span>Total Keys: <strong>' + totalKeys + '</strong></span>' +
            '<span>Tree Depth: <strong>' + tree.tree_depth + '</strong></span>';
    }

    function onTreeUpdate(tree, treePath) {
        currentTree = tree;
        currentTreePath = treePath || null;
        // Any new tree invalidates cached data-node snapshots — positions /
        // capacities may have changed even for surviving ids.
        dataNodeCache = {};
        if (!tree) return;
        currentLayout = buildTreeLayout(tree);

        // Drop selection if the selected node no longer exists.
        if (selectedNodeId >= 0 && !currentLayout.nodeMap[selectedNodeId]) {
            selectedNodeId = -1;
        }

        renderTree(currentLayout, currentTreePath);
        updateTreeStats(tree);
    }

    function nodeInfoFromLayout(nid) {
        return currentLayout && currentLayout.nodeMap ? currentLayout.nodeMap[nid] : null;
    }

    // ===== Middle Panel (Gapped Array / Model Node Detail) =====

    function renderSelectedNode() {
        if (selectedNodeId < 0) {
            arrayPanelTitle.textContent = 'Node Inspector';
            arrayPanelSubtitle.textContent = 'Click any node in the RMI tree to inspect it.';
            arrayPanelBody.innerHTML = '';
            arrayStatsEl.innerHTML = '';
            return;
        }
        var node = nodeInfoFromLayout(selectedNodeId);
        if (!node) {
            arrayPanelTitle.textContent = 'Node #' + selectedNodeId;
            arrayPanelSubtitle.textContent = '(gone)';
            arrayPanelBody.innerHTML = '';
            arrayStatsEl.innerHTML = '';
            return;
        }
        if (node.type === 'model') {
            renderModelNodeDetail(node);
        } else {
            renderDataNodeDetail(node);
        }
    }

    function renderModelNodeDetail(node) {
        arrayPanelTitle.textContent = 'Model Node M#' + node.id;
        arrayPanelSubtitle.textContent = 'Inner node — routes keys to one of its children via its linear model.';

        var html = '<div class="mn-detail">';
        html += '<div class="mn-model-card">'
             + '<span>model: <code>pos = ' + formatSlope(node.slope) + ' \u00b7 key + ' + formatIntercept(node.intercept) + '</code></span>'
             + '<span>level: <code>' + node.level + '</code></span>'
             + '<span>fanout: <code>' + node.num_children + '</code></span>'
             + '<span>dup: <code>2<sup>' + (node.dup || 0) + '</sup></code></span>'
             + '</div>';

        html += '<div class="mn-children-title">children (bucket \u2192 node)</div>';
        html += '<div class="mn-children">';
        var seenChild = {};
        for (var i = 0; i < (node.edges || []).length; i++) {
            var e = node.edges[i];
            if (seenChild[e.child_id]) continue;
            // Coalesce contiguous bucket ranges that point to the same child.
            var start = e.bucket_id;
            var end = e.bucket_id;
            for (var j = i + 1; j < node.edges.length; j++) {
                if (node.edges[j].child_id === e.child_id && node.edges[j].bucket_id === end + 1) {
                    end = node.edges[j].bucket_id;
                    seenChild[e.child_id] = true;
                } else break;
            }
            seenChild[e.child_id] = true;

            var childInfo = nodeInfoFromLayout(e.child_id);
            var cType = childInfo ? childInfo.type : 'model';
            var cls = 'mn-child mn-child-' + (cType === 'model' ? 'model' : 'data');
            var bucketStr = start === end ? ('#' + start) : ('#' + start + '-' + end);
            var labelStr = (cType === 'model' ? 'M#' : 'D#') + e.child_id;
            var subStr = '';
            if (childInfo) {
                if (cType === 'model') {
                    subStr = childInfo.num_children + ' ch';
                } else {
                    subStr = childInfo.num_keys + '/' + childInfo.capacity;
                }
            }
            html += '<div class="' + cls + '" data-child-id="' + e.child_id + '">'
                 + '<span class="mn-child-bucket">' + bucketStr + '</span>'
                 + '<span class="mn-child-label">' + labelStr + '</span>'
                 + '<span class="mn-child-bucket">' + subStr + '</span>'
                 + '</div>';
        }
        html += '</div></div>';
        arrayPanelBody.innerHTML = html;

        var childEls = arrayPanelBody.querySelectorAll('.mn-child');
        for (var k = 0; k < childEls.length; k++) {
            childEls[k].addEventListener('click', function () {
                var cid = parseInt(this.getAttribute('data-child-id'));
                selectNode(cid);
            });
        }

        arrayStatsEl.innerHTML =
            '<span>Level: <strong>' + node.level + '</strong></span>' +
            '<span>Children: <strong>' + node.num_children + '</strong></span>' +
            '<span>Slope: <strong>' + formatSlope(node.slope) + '</strong></span>' +
            '<span>Intercept: <strong>' + formatIntercept(node.intercept) + '</strong></span>';
    }

    function renderDataNodeDetail(node) {
        arrayPanelTitle.textContent = 'Data Node D#' + node.id;
        arrayPanelSubtitle.textContent = 'Leaf — stores key/payload pairs in a gapped array with its own linear model.';

        var cached = dataNodeCache[node.id];
        if (!cached) {
            // Show a placeholder and request the snapshot from the server.
            arrayPanelBody.innerHTML = '<div class="mn-detail"><div class="mn-model-card">Loading gapped array\u2026</div></div>';
            arrayStatsEl.innerHTML = '';
            send({ action: 'get_data_node', node_id: node.id });
            return;
        }

        // If the op info applies to this data node, use it for highlights.
        var opInfo = (currentOpDataNodeId === node.id && currentOpInfo) ? currentOpInfo : null;

        var modelLine =
            '<div class="mn-model-card">'
          + '<span>model: <code>pos = ' + formatSlope(node.slope) + ' \u00b7 key + ' + formatIntercept(node.intercept) + '</code></span>'
          + '<span>level: <code>' + node.level + '</code></span>'
          + '<span>keys: <code>' + cached.num_keys + '/' + cached.capacity + '</code></span>'
          + '</div>';

        var keys = cached.keys || [];
        var insertPos = opInfo ? opInfo.insertPosition : -1;
        var lookupPos = opInfo ? opInfo.lookupPosition : -1;
        var predictedPos = opInfo ? opInfo.predictedPos : -1;
        var numShifts = opInfo ? opInfo.numShifts : 0;
        var isInsert = opInfo ? opInfo.isInsert : false;

        var cellsHtml = '<div class="ga-cells">';
        for (var i = 0; i < keys.length; i++) {
            var slot = keys[i];
            var classes = 'ga-cell';
            var label = '';
            if (slot.filled) { classes += ' ga-filled'; label = formatKey(slot.key); }
            else { classes += ' ga-gap'; }

            if (isInsert && insertPos >= 0 && i === insertPos) classes += ' ga-op-pos';
            else if (!isInsert && lookupPos >= 0 && i === lookupPos) classes += ' ga-op-pos';

            if (isInsert && numShifts > 0 && insertPos >= 0 &&
                i > insertPos && i <= insertPos + numShifts) {
                classes += ' ga-shifted';
            }

            cellsHtml += '<div class="' + classes + '">';
            if (predictedPos >= 0 && i === predictedPos) {
                cellsHtml += '<div class="ga-predicted-marker"></div>';
            }
            cellsHtml += '<span class="ga-label">' + label + '</span>';
            cellsHtml += '<span class="ga-index">' + i + '</span>';
            cellsHtml += '</div>';
        }
        cellsHtml += '</div>';

        arrayPanelBody.innerHTML = '<div class="mn-detail">' + modelLine + cellsHtml + '</div>';

        var fillPct = cached.capacity > 0 ? (100 * cached.num_keys / cached.capacity).toFixed(1) : '0.0';
        var statsHtml =
            '<span>Capacity: <strong>' + cached.capacity + '</strong></span>' +
            '<span>Filled: <strong>' + cached.num_keys + '</strong></span>' +
            '<span>Fill Ratio: <strong>' + fillPct + '%</strong></span>';
        if (isInsert) statsHtml += '<span>Shifts: <strong>' + numShifts + '</strong></span>';
        arrayStatsEl.innerHTML = statsHtml;
    }

    function selectNode(nodeId) {
        selectedNodeId = nodeId;
        if (currentLayout) renderTree(currentLayout, currentTreePath);
        renderSelectedNode();
    }

    function formatKey(key) {
        if (typeof key !== 'number') return String(key);
        if (Number.isInteger(key)) return String(key);
        return key.toFixed(1);
    }

    // ===== Exponential Search Visualization =====

    function renderExpSearch(expSearch, capacity) {
        if (!expSearch || typeof expSearch.predicted_pos !== 'number') {
            searchPanelTitle.textContent = 'Exponential Search';
            clearCanvas(searchCanvas, searchCtx);
            searchStatsEl.innerHTML = '';
            return;
        }

        currentExpSearch = expSearch;
        currentExpCapacity = capacity;

        searchPanelTitle.textContent = 'Exponential Search';

        var dpr = window.devicePixelRatio || 1;
        var container = searchCanvas.parentElement;
        var cw = container.clientWidth - 2;

        var steps = expSearch.steps || [];
        var padL = 36, padR = 36, padTop = 40, barH = 20;
        var bracketSpacing = 16;
        // Height grows with the number of exp-search steps but stays compact.
        var desiredH = padTop + barH + 18 + Math.max(steps.length, 1) * bracketSpacing + 16;
        var ch = Math.max(110, desiredH);

        searchCanvas.style.width = cw + 'px';
        searchCanvas.style.height = ch + 'px';
        searchCanvas.width = cw * dpr;
        searchCanvas.height = ch * dpr;
        searchCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        searchCtx.clearRect(0, 0, cw, ch);

        var barW = cw - padL - padR;
        var numSlots = Math.max(capacity, 1);

        function slotX(pos) {
            return padL + (pos + 0.5) * (barW / numSlots);
        }

        var barY = padTop;

        // Draw position bar background
        searchCtx.fillStyle = '#1e293b';
        searchCtx.fillRect(padL, barY, barW, barH);
        searchCtx.strokeStyle = '#334155';
        searchCtx.lineWidth = 1;
        searchCtx.strokeRect(padL, barY, barW, barH);

        // Draw slot tick marks
        searchCtx.strokeStyle = '#334155';
        searchCtx.lineWidth = 0.5;
        var slotW = barW / numSlots;
        for (var i = 0; i <= numSlots; i++) {
            var sx = padL + i * slotW;
            searchCtx.beginPath();
            searchCtx.moveTo(sx, barY);
            searchCtx.lineTo(sx, barY + barH);
            searchCtx.stroke();
        }

        // Draw slot index labels (sparse for large arrays)
        searchCtx.font = '9px Inter, sans-serif';
        searchCtx.fillStyle = '#6b7280';
        searchCtx.textAlign = 'center';
        searchCtx.textBaseline = 'top';
        var labelStep = Math.max(1, Math.ceil(numSlots / 20));
        for (var li = 0; li < numSlots; li += labelStep) {
            searchCtx.fillText(String(li), slotX(li), barY + barH + 3);
        }

        // Overall direction: always from predicted toward actual. Per-step
        // direction from the backend can occasionally disagree at the final
        // expand (when the window already brackets the key but the loop
        // recorded a leftward step), so we compute it once here to guarantee
        // the arrow always points the same way the search is heading.
        var overallDir = 'none';
        if (expSearch.actual_pos > expSearch.predicted_pos) overallDir = 'right';
        else if (expSearch.actual_pos < expSearch.predicted_pos) overallDir = 'left';

        // Draw exponential search step brackets below the bar
        var bracketY = barY + barH + 12;

        for (var si = 0; si < steps.length; si++) {
            var step = steps[si];
            var leftX = slotX(step.range_left);
            var rightX = slotX(step.range_right);
            var by = bracketY + si * bracketSpacing;
            var opacity = 0.5 + 0.5 * ((si + 1) / Math.max(steps.length, 1));

            searchCtx.strokeStyle = 'rgba(239, 68, 68, ' + opacity + ')';
            searchCtx.lineWidth = 2;

            // Draw bracket: vertical ticks at ends + horizontal line
            var tickH = 6;
            searchCtx.beginPath();
            searchCtx.moveTo(leftX, by);
            searchCtx.lineTo(leftX, by + tickH);
            searchCtx.stroke();

            searchCtx.beginPath();
            searchCtx.moveTo(rightX, by);
            searchCtx.lineTo(rightX, by + tickH);
            searchCtx.stroke();

            searchCtx.beginPath();
            searchCtx.moveTo(leftX, by + tickH / 2);
            searchCtx.lineTo(rightX, by + tickH / 2);
            searchCtx.stroke();

            // Direction arrow — use overallDir so it always points from
            // predicted toward actual, regardless of per-step quirks.
            var arrowSize = 5;
            searchCtx.fillStyle = 'rgba(239, 68, 68, ' + opacity + ')';
            searchCtx.beginPath();
            if (overallDir === 'right') {
                searchCtx.moveTo(rightX - 2, by + tickH / 2 - arrowSize);
                searchCtx.lineTo(rightX + arrowSize, by + tickH / 2);
                searchCtx.lineTo(rightX - 2, by + tickH / 2 + arrowSize);
            } else if (overallDir === 'left') {
                searchCtx.moveTo(leftX + 2, by + tickH / 2 - arrowSize);
                searchCtx.lineTo(leftX - arrowSize, by + tickH / 2);
                searchCtx.lineTo(leftX + 2, by + tickH / 2 + arrowSize);
            }
            searchCtx.fill();

            // Step label
            searchCtx.font = '9px Inter, sans-serif';
            searchCtx.fillStyle = 'rgba(239, 68, 68, ' + opacity + ')';
            searchCtx.textAlign = 'left';
            searchCtx.textBaseline = 'middle';
            var labelX = (overallDir === 'left') ? leftX - arrowSize - 4 : rightX + arrowSize + 4;
            if (overallDir === 'left') searchCtx.textAlign = 'right';
            searchCtx.fillText('Step ' + (si + 1) + ' [' + step.range_left + '..' + step.range_right + ']', labelX, by + tickH / 2);
        }

        // Draw predicted position marker (purple)
        var predX = slotX(expSearch.predicted_pos);
        searchCtx.fillStyle = '#8b5cf6';
        searchCtx.beginPath();
        searchCtx.moveTo(predX, barY - 2);
        searchCtx.lineTo(predX - 7, barY - 14);
        searchCtx.lineTo(predX + 7, barY - 14);
        searchCtx.closePath();
        searchCtx.fill();

        searchCtx.font = '600 10px Inter, sans-serif';
        searchCtx.fillStyle = '#8b5cf6';
        searchCtx.textAlign = 'center';
        searchCtx.textBaseline = 'bottom';
        searchCtx.fillText('Pred: ' + expSearch.predicted_pos, predX, barY - 15);

        // Draw actual position marker (green)
        var actX = slotX(expSearch.actual_pos);
        searchCtx.fillStyle = '#10b981';
        searchCtx.beginPath();
        searchCtx.moveTo(actX, barY - 2);
        searchCtx.lineTo(actX - 7, barY - 14);
        searchCtx.lineTo(actX + 7, barY - 14);
        searchCtx.closePath();
        searchCtx.fill();

        // Offset label if too close to predicted
        var actLabelY = barY - 15;
        if (Math.abs(predX - actX) < 50 && expSearch.predicted_pos !== expSearch.actual_pos) {
            actLabelY = barY - 27;
        }
        searchCtx.font = '600 10px Inter, sans-serif';
        searchCtx.fillStyle = '#10b981';
        searchCtx.textAlign = 'center';
        searchCtx.textBaseline = 'bottom';
        searchCtx.fillText('Actual: ' + expSearch.actual_pos, actX, actLabelY);

        // Direct Hit indicator
        var modelError = typeof expSearch.model_error === 'number' ? expSearch.model_error : Math.abs(expSearch.predicted_pos - expSearch.actual_pos);
        if (modelError === 0) {
            searchCtx.font = '700 14px Inter, sans-serif';
            searchCtx.fillStyle = '#10b981';
            searchCtx.textAlign = 'center';
            searchCtx.textBaseline = 'top';
            searchCtx.shadowColor = 'rgba(16, 185, 129, 0.6)';
            searchCtx.shadowBlur = 10;
            searchCtx.fillText('Direct Hit!', cw / 2, padTop - 5);
            searchCtx.shadowColor = 'transparent';
            searchCtx.shadowBlur = 0;
        }

        // Stats
        searchStatsEl.innerHTML =
            '<span>Predicted Pos: <strong>' + expSearch.predicted_pos + '</strong></span>' +
            '<span>Actual Pos: <strong>' + expSearch.actual_pos + '</strong></span>' +
            '<span>Steps: <strong>' + (expSearch.num_steps || 0) + '</strong></span>' +
            '<span>Model Error: <strong>' + modelError + '</strong></span>';
    }

    function clearCanvas(canvas, ctx) {
        var dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    function clearExpSearch() {
        currentExpSearch = null;
        currentExpCapacity = 0;
        searchPanelTitle.textContent = 'Exponential Search';
        clearCanvas(searchCanvas, searchCtx);
        searchStatsEl.innerHTML = '';
    }

    // ===== Message Handling =====

    function applyOpResult(data, isInsert) {
        if (data.stats) updateGlobalStats(data.stats);
        if (data.tree) onTreeUpdate(data.tree, data.tree_path || null);

        var expSearch = data.exponential_search || {};
        var dn = data.data_node;
        if (dn && typeof dn.node_id === 'number') {
            dataNodeCache[dn.node_id] = dn;
            currentOpDataNodeId = dn.node_id;
        } else {
            currentOpDataNodeId = -1;
        }
        currentOpInfo = {
            isInsert: isInsert,
            insertPosition: isInsert && typeof data.insert_position === 'number' ? data.insert_position : -1,
            lookupPosition: !isInsert && typeof expSearch.actual_pos === 'number' ? expSearch.actual_pos : -1,
            predictedPos: typeof expSearch.predicted_pos === 'number' ? expSearch.predicted_pos : -1,
            numShifts: typeof data.num_shifts === 'number' ? data.num_shifts : 0
        };

        // Auto-select the op's data node unless the user has pinned another.
        if (selectedNodeId < 0 || !nodeInfoFromLayout(selectedNodeId)) {
            selectedNodeId = currentOpDataNodeId;
        } else {
            // If the user had previously pinned the op's data node (or it's
            // still the op target), keep it; otherwise leave selection alone.
        }
        if (currentLayout) renderTree(currentLayout, currentTreePath);
        renderSelectedNode();

        var dnCap = dn ? (dn.capacity || (dn.keys ? dn.keys.length : 0)) : 0;
        renderExpSearch(expSearch, dnCap);
    }

    function handleMessage(data) {
        var action = data.action;

        if (action === 'hello') {
            if (data.stats) updateGlobalStats(data.stats);
            return;
        }

        if (action === 'tree') {
            if (data.stats) updateGlobalStats(data.stats);
            if (data.tree) onTreeUpdate(data.tree, null);
            renderSelectedNode();
            return;
        }

        if (action === 'reset_ok' || action === 'bulk_load_ok') {
            if (data.stats) updateGlobalStats(data.stats);
            currentOpInfo = null;
            currentOpDataNodeId = -1;
            selectedNodeId = -1;
            if (data.tree) onTreeUpdate(data.tree, null);
            renderSelectedNode();
            clearExpSearch();
            return;
        }

        if (action === 'insert_result' || action === 'insert_many_ok') {
            applyOpResult(data, true);
            return;
        }

        if (action === 'lookup_result') {
            applyOpResult(data, false);
            return;
        }

        if (action === 'data_node') {
            if (data.data_node && typeof data.data_node.node_id === 'number') {
                dataNodeCache[data.data_node.node_id] = data.data_node;
                if (selectedNodeId === data.data_node.node_id) renderSelectedNode();
            }
            return;
        }

        if (action === 'stats') {
            updateGlobalStats(data.stats);
            return;
        }
    }

    // ===== Controls =====

    btnBulkLoad.addEventListener('click', function () { send({ action: 'bulk_load' }); });
    btnInsertUniform.addEventListener('click', function () { send({ action: 'insert_uniform' }); });
    btnInsertSkew.addEventListener('click', function () { send({ action: 'insert_skew' }); });
    btnInsertManyUniform.addEventListener('click', function () { send({ action: 'insert_many', count: 50, mode: 'uniform' }); });
    btnInsertManySkew.addEventListener('click', function () { send({ action: 'insert_many', count: 50, mode: 'skew' }); });
    btnLookup.addEventListener('click', function () {
        var key = lookupKeyInput.value.trim();
        if (key !== '') { send({ action: 'lookup', key: parseFloat(key) }); }
        else { send({ action: 'lookup' }); }
    });
    btnReset.addEventListener('click', function () { send({ action: 'reset' }); });

    // ===== Tree Canvas Click Handling =====

    treeCanvas.addEventListener('click', function (ev) {
        var rect = treeCanvas.getBoundingClientRect();
        var x = ev.clientX - rect.left;
        var y = ev.clientY - rect.top;
        for (var i = nodeHitRects.length - 1; i >= 0; i--) {
            var r = nodeHitRects[i];
            if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
                selectNode(r.node_id);
                return;
            }
        }
        // Clicked empty area — clear selection.
        if (selectedNodeId !== -1) selectNode(-1);
    });

    // ===== Resize =====

    window.addEventListener('resize', function () {
        if (currentTree) {
            var layout = buildTreeLayout(currentTree);
            renderTree(layout, currentTreePath);
        }
        if (currentExpSearch) {
            renderExpSearch(currentExpSearch, currentExpCapacity);
        }
    });

    // ===== Detail-of-ALEX iframe auto-resize =====
    // Keep the embedded demo's iframe sized to its content so the outer page
    // scrolls seamlessly through it (no inner scrollbar).
    //
    // Two caveats the demo was never built to handle inside an iframe:
    //   1. #hero has `min-height: 100vh`, which would grow every time we
    //      expand the iframe, creating an infinite feedback loop.
    //   2. Chart.js canvases with `responsive: true` want a stable viewport;
    //      auto-growing would also feed back through them.
    // We inject a small stylesheet once at load time to pin the hero height,
    // then measure after the inner page has settled (no live observer).
    (function setupDetailFrame() {
        var frame = document.getElementById('detail-frame');
        if (!frame) return;

        function injectOverride(doc) {
            if (!doc) return;
            if (doc.getElementById('detail-embed-override')) return;
            var s = doc.createElement('style');
            s.id = 'detail-embed-override';
            // Pin #hero's min-height to the parent viewport so the hero keeps
            // its "fills the screen" feel without feeding the resize loop.
            s.textContent =
                '#hero{min-height:' + window.innerHeight + 'px !important;}' +
                'html,body{overflow:hidden !important;}';
            doc.head.appendChild(s);
        }

        function measure() {
            try {
                var doc = frame.contentDocument;
                if (!doc || !doc.body) return;
                var h = Math.max(
                    doc.body.scrollHeight,
                    doc.documentElement ? doc.documentElement.scrollHeight : 0
                );
                if (h > 0) frame.style.height = h + 'px';
            } catch (e) { /* same-origin only; nothing we can do */ }
        }

        frame.addEventListener('load', function () {
            injectOverride(frame.contentDocument);
            // Measure a few times to catch late layouts (fonts, charts) but
            // keep the cadence short and bounded so we can't runaway.
            var delays = [0, 150, 400, 900, 1800, 3200];
            delays.forEach(function (d) { setTimeout(measure, d); });
        });

        window.addEventListener('resize', function () {
            try {
                var s = frame.contentDocument && frame.contentDocument.getElementById('detail-embed-override');
                if (s) s.textContent =
                    '#hero{min-height:' + window.innerHeight + 'px !important;}' +
                    'html,body{overflow:hidden !important;}';
            } catch (e) {}
            measure();
        });
    })();

    // ===== Init =====

    setConnected(false);
    connect();
})();
