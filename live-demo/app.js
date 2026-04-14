(function () {
    'use strict';

    var statusDot = document.getElementById('status-dot');
    var statusText = document.getElementById('status-text');
    var btnInsertUniform = document.getElementById('btn-insert-uniform');
    var btnInsertSkew = document.getElementById('btn-insert-skew');
    var btnLookup = document.getElementById('btn-lookup');
    var btnReset = document.getElementById('btn-reset');
    var lookupKeyInput = document.getElementById('lookup-key');
    var globalStatsEl = document.getElementById('global-stats');
    var treeCanvas = document.getElementById('canvas-tree');
    var treeCtx = treeCanvas.getContext('2d');
    var treePanelTitle = document.getElementById('tree-panel-title');
    var treeStatsEl = document.getElementById('tree-stats');
    var arrayPanelTitle = document.getElementById('array-panel-title');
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
    var currentDataNode = null;
    var currentOpInfo = null;
    var currentExpSearch = null;
    var currentExpCapacity = 0;

    // ===== Connection =====

    function setConnected(connected) {
        if (connected) {
            statusDot.classList.add('connected');
            statusText.textContent = 'Connected';
        } else {
            statusDot.classList.remove('connected');
            statusText.textContent = 'Disconnected';
        }
        btnInsertUniform.disabled = !connected;
        btnInsertSkew.disabled = !connected;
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
    var NODE_H = 48;
    var LEVEL_GAP = 70;
    var NODE_GAP = 16;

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
        for (i = 0; i < tree.edges.length; i++) {
            e = tree.edges[i];
            if (!childrenMap[e.parent_id]) childrenMap[e.parent_id] = [];
            if (!childSet[e.child_id]) {
                childrenMap[e.parent_id].push(e.child_id);
                childSet[e.child_id] = true;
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
            var cx = tx(pos.x);
            var cy = ty(pos.y);
            var hw = NODE_W * scale / 2;
            var hh = NODE_H * scale / 2;
            var r = 6 * scale;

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

            // Node text
            var fontSize = Math.max(9, Math.min(12, 12 * scale));
            treeCtx.font = '600 ' + fontSize + 'px Inter, sans-serif';
            treeCtx.textAlign = 'center';
            treeCtx.textBaseline = 'middle';

            if (node.type === 'model') {
                treeCtx.fillStyle = '#60a5fa';
                treeCtx.fillText('M#' + nid, cx, cy - fontSize * 0.55);
                treeCtx.font = (fontSize - 1) + 'px Inter, sans-serif';
                treeCtx.fillStyle = '#9ca3af';
                var slopeStr = node.slope.toFixed(3);
                var intStr = node.intercept.toFixed(1);
                treeCtx.fillText('s=' + slopeStr + ' b=' + intStr, cx, cy + fontSize * 0.55);
            } else {
                treeCtx.fillStyle = '#34d399';
                treeCtx.fillText('D#' + nid, cx, cy - fontSize * 0.55);
                treeCtx.font = (fontSize - 1) + 'px Inter, sans-serif';
                treeCtx.fillStyle = '#9ca3af';
                var fillPct = (node.fill_ratio * 100).toFixed(0);
                treeCtx.fillText(node.num_keys + ' keys ' + fillPct + '%', cx, cy + fontSize * 0.55);
            }
        }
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
        if (!tree) return;
        var layout = buildTreeLayout(tree);
        renderTree(layout, currentTreePath);
        updateTreeStats(tree);
    }

    // ===== Gapped Array Visualization =====

    function renderGappedArray(dataNode, opInfo) {
        if (!dataNode) {
            arrayPanelTitle.textContent = 'Gapped Array';
            arrayPanelBody.innerHTML = '';
            arrayStatsEl.innerHTML = '';
            return;
        }

        currentDataNode = dataNode;
        currentOpInfo = opInfo;

        arrayPanelTitle.textContent = 'Data Node #' + dataNode.node_id + ' \u2014 Gapped Array';

        var keys = dataNode.keys;
        var insertPos = opInfo ? opInfo.insertPosition : -1;
        var lookupPos = opInfo ? opInfo.lookupPosition : -1;
        var predictedPos = opInfo ? opInfo.predictedPos : -1;
        var numShifts = opInfo ? opInfo.numShifts : 0;
        var isInsert = opInfo ? opInfo.isInsert : false;

        var html = '<div class="ga-cells">';
        for (var i = 0; i < keys.length; i++) {
            var slot = keys[i];
            var classes = 'ga-cell';
            var extraStyle = '';
            var label = '';

            if (slot.filled) {
                classes += ' ga-filled';
                label = formatKey(slot.key);
            } else {
                classes += ' ga-gap';
            }

            if (isInsert && insertPos >= 0 && i === insertPos) {
                classes += ' ga-op-pos';
            } else if (!isInsert && lookupPos >= 0 && i === lookupPos) {
                classes += ' ga-op-pos';
            }

            if (isInsert && numShifts > 0 && insertPos >= 0) {
                if (i > insertPos && i <= insertPos + numShifts) {
                    classes += ' ga-shifted';
                }
            }

            html += '<div class="' + classes + '"' + extraStyle + '>';
            if (predictedPos >= 0 && i === predictedPos) {
                html += '<div class="ga-predicted-marker"></div>';
            }
            html += '<span class="ga-label">' + label + '</span>';
            html += '<span class="ga-index">' + i + '</span>';
            html += '</div>';
        }
        html += '</div>';

        arrayPanelBody.innerHTML = html;

        var fillCount = dataNode.num_keys;
        var fillPct = (dataNode.fill_ratio * 100).toFixed(1);
        var statsHtml =
            '<span>Capacity: <strong>' + dataNode.capacity + '</strong></span>' +
            '<span>Filled: <strong>' + fillCount + '</strong></span>' +
            '<span>Fill Ratio: <strong>' + fillPct + '%</strong></span>';
        if (isInsert) {
            statsHtml += '<span>Shifts: <strong>' + numShifts + '</strong></span>';
        }
        arrayStatsEl.innerHTML = statsHtml;
    }

    function formatKey(key) {
        if (typeof key !== 'number') return String(key);
        if (Number.isInteger(key)) return String(key);
        return key.toFixed(1);
    }

    function clearGappedArray() {
        currentDataNode = null;
        currentOpInfo = null;
        arrayPanelTitle.textContent = 'Gapped Array';
        arrayPanelBody.innerHTML = '';
        arrayStatsEl.innerHTML = '';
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
        var ch = Math.max(200, container.clientHeight || 200);

        searchCanvas.style.width = cw + 'px';
        searchCanvas.style.height = ch + 'px';
        searchCanvas.width = cw * dpr;
        searchCanvas.height = ch * dpr;
        searchCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        searchCtx.clearRect(0, 0, cw, ch);

        var padL = 40, padR = 40, padTop = 50, barH = 28;
        var barW = cw - padL - padR;
        var numSlots = Math.max(capacity, 1);

        function slotX(pos) {
            return padL + (pos + 0.5) * (barW / numSlots);
        }

        var barY = padTop + 30;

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

        // Draw exponential search step brackets below the bar
        var steps = expSearch.steps || [];
        var bracketY = barY + barH + 20;
        var bracketSpacing = 22;

        for (var si = 0; si < steps.length; si++) {
            var step = steps[si];
            var leftX = slotX(step.range_left);
            var rightX = slotX(step.range_right);
            var by = bracketY + si * bracketSpacing;
            var opacity = 0.5 + 0.5 * ((si + 1) / Math.max(steps.length, 1));

            searchCtx.strokeStyle = 'rgba(239, 68, 68, ' + opacity + ')';
            searchCtx.lineWidth = 2;

            // Draw bracket: vertical ticks at ends + horizontal line
            var tickH = 8;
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

            // Direction arrow
            var arrowDir = step.direction;
            var midX = (leftX + rightX) / 2;
            var arrowSize = 5;
            searchCtx.fillStyle = 'rgba(239, 68, 68, ' + opacity + ')';
            searchCtx.beginPath();
            if (arrowDir === 'right' || arrowDir === 1) {
                searchCtx.moveTo(rightX - 2, by + tickH / 2 - arrowSize);
                searchCtx.lineTo(rightX + arrowSize, by + tickH / 2);
                searchCtx.lineTo(rightX - 2, by + tickH / 2 + arrowSize);
            } else if (arrowDir === 'left' || arrowDir === -1) {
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
            searchCtx.fillText('Step ' + (si + 1) + ' [' + step.range_left + '..' + step.range_right + ']', rightX + 8, by + tickH / 2);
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

    function handleMessage(data) {
        var action = data.action;

        if (action === 'hello') {
            if (data.stats) updateGlobalStats(data.stats);
            return;
        }

        if (action === 'tree') {
            if (data.stats) updateGlobalStats(data.stats);
            if (data.tree) onTreeUpdate(data.tree, null);
            return;
        }

        if (action === 'reset_ok') {
            if (data.stats) updateGlobalStats(data.stats);
            if (data.tree) onTreeUpdate(data.tree, null);
            clearGappedArray();
            clearExpSearch();
            return;
        }

        if (action === 'insert_result') {
            if (data.stats) updateGlobalStats(data.stats);
            if (data.tree) onTreeUpdate(data.tree, data.tree_path || null);
            var expSearch = data.exponential_search || {};
            renderGappedArray(data.data_node, {
                isInsert: true,
                insertPosition: typeof data.insert_position === 'number' ? data.insert_position : -1,
                lookupPosition: -1,
                predictedPos: typeof expSearch.predicted_pos === 'number' ? expSearch.predicted_pos : -1,
                numShifts: typeof data.num_shifts === 'number' ? data.num_shifts : 0
            });
            var dnCap = data.data_node ? (data.data_node.capacity || data.data_node.keys.length) : 0;
            renderExpSearch(expSearch, dnCap);
            return;
        }

        if (action === 'lookup_result') {
            if (data.stats) updateGlobalStats(data.stats);
            if (data.tree) onTreeUpdate(data.tree, data.tree_path || null);
            var expSearchL = data.exponential_search || {};
            renderGappedArray(data.data_node, {
                isInsert: false,
                insertPosition: -1,
                lookupPosition: typeof expSearchL.actual_pos === 'number' ? expSearchL.actual_pos : -1,
                predictedPos: typeof expSearchL.predicted_pos === 'number' ? expSearchL.predicted_pos : -1,
                numShifts: 0
            });
            var dnCapL = data.data_node ? (data.data_node.capacity || data.data_node.keys.length) : 0;
            renderExpSearch(expSearchL, dnCapL);
            return;
        }

        if (action === 'stats') {
            updateGlobalStats(data.stats);
            return;
        }
    }

    // ===== Controls =====

    btnInsertUniform.addEventListener('click', function () { send({ action: 'insert_uniform' }); });
    btnInsertSkew.addEventListener('click', function () { send({ action: 'insert_skew' }); });
    btnLookup.addEventListener('click', function () {
        var key = lookupKeyInput.value.trim();
        if (key !== '') { send({ action: 'lookup', key: parseFloat(key) }); }
        else { send({ action: 'lookup' }); }
    });
    btnReset.addEventListener('click', function () { send({ action: 'reset' }); });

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

    // ===== Init =====

    setConnected(false);
    connect();
})();
