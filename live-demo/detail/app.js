// ============================================================
// ALEX Interactive Demo - Visualization Logic
// ============================================================

// Polyfill for CanvasRenderingContext2D.roundRect (Safari < 16, older browsers)
if (!CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
        const radius = typeof r === 'number' ? r : (Array.isArray(r) ? r[0] : 0);
        this.moveTo(x + radius, y);
        this.lineTo(x + w - radius, y);
        this.quadraticCurveTo(x + w, y, x + w, y + radius);
        this.lineTo(x + w, y + h - radius);
        this.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        this.lineTo(x + radius, y + h);
        this.quadraticCurveTo(x, y + h, x, y + h - radius);
        this.lineTo(x, y + radius);
        this.quadraticCurveTo(x, y, x + radius, y);
        this.closePath();
    };
}

document.addEventListener('DOMContentLoaded', () => {
    initGappedArrayDemo();
    initModelSearchDemo();
    initAdaptiveTreeDemo();
    drawSplitDiagrams();
    window.addEventListener('resize', drawSplitDiagrams);
});

// ============================================================
// Chart.js Global Configuration
// ============================================================
Chart.defaults.color = '#9ca3af';
Chart.defaults.borderColor = '#1e293b';
Chart.defaults.font.family = "'Inter', sans-serif";

// ============================================================
// 1. GAPPED ARRAY DEMO
// ============================================================
function initGappedArrayDemo() {
    const PACKED_SIZE = 30;
    const GAPPED_SIZE = 42;
    const INITIAL_KEYS = [3,7,11,15,19,23,27,31,35,39,43,47,51,55,59,63,67,71,75,79,83,87];

    let packedArray = [...INITIAL_KEYS];
    let gappedData = [];
    let totalPackedShifts = 0;
    let totalGappedShifts = 0;
    let insertCount = 0;
    let shiftsHistory = { packed: [0], gapped: [0], labels: [0] };

    // Initialize gapped array with gaps distributed by linear model
    function initGappedArray() {
        gappedData = new Array(GAPPED_SIZE).fill(null);
        const step = GAPPED_SIZE / INITIAL_KEYS.length;
        for (let i = 0; i < INITIAL_KEYS.length; i++) {
            const pos = Math.min(Math.floor(i * step), GAPPED_SIZE - 1);
            gappedData[pos] = INITIAL_KEYS[i];
        }
    }
    initGappedArray();

    function renderArray(containerId, data, isGapped) {
        const container = document.getElementById(containerId);
        container.innerHTML = '';
        for (let i = 0; i < data.length; i++) {
            const slot = document.createElement('div');
            slot.className = 'array-slot';
            if (isGapped && data[i] === null) {
                slot.classList.add('gap');
            } else if (data[i] !== null && data[i] !== undefined) {
                slot.classList.add('filled');
                slot.textContent = data[i];
            } else {
                slot.classList.add('gap');
            }
            slot.dataset.index = i;
            container.appendChild(slot);
        }
    }

    function insertPacked(key) {
        // Find insertion position
        let pos = 0;
        while (pos < packedArray.length && packedArray[pos] < key) pos++;
        const shifts = packedArray.length - pos;
        packedArray.splice(pos, 0, key);
        if (packedArray.length > PACKED_SIZE + 15) packedArray.length = PACKED_SIZE + 15;

        // Highlight every cell that actually moved (all of them, not just 5)
        const lastShifted = Math.min(pos + shifts, packedArray.length - 1);
        setTimeout(() => {
            highlightSlot('packed-array', pos, 'highlight-insert');
            for (let i = pos + 1; i <= lastShifted; i++) {
                highlightSlot('packed-array', i, 'highlight-shift');
            }
        }, 50);
        return shifts;
    }

    function insertGapped(key) {
        // Find the correct sorted insertion position, treating gaps as transparent.
        // After this loop, every filled slot strictly before insertPos is < key,
        // and every filled slot at or after insertPos is > key.
        let insertPos = 0;
        while (insertPos < GAPPED_SIZE &&
               (gappedData[insertPos] === null || gappedData[insertPos] < key)) {
            insertPos++;
        }

        // Look for the nearest gap on either side of insertPos.
        // A gap at insertPos itself counts as the right-side gap (zero shifts).
        let rightGap = -1, leftGap = -1;
        for (let i = insertPos; i < GAPPED_SIZE; i++) {
            if (gappedData[i] === null) { rightGap = i; break; }
        }
        for (let i = insertPos - 1; i >= 0; i--) {
            if (gappedData[i] === null) { leftGap = i; break; }
        }

        // Fallback: array is full, just append (educational simplification)
        if (rightGap === -1 && leftGap === -1) {
            gappedData.push(key);
            return 1;
        }

        const rightDist = rightGap === -1 ? Infinity : rightGap - insertPos;
        const leftDist = leftGap === -1 ? Infinity : (insertPos - 1 - leftGap);

        let shifts, target, shiftStart, shiftEnd;
        if (rightDist <= leftDist) {
            // Shift the run [insertPos, rightGap-1] one cell to the right
            shifts = rightDist;
            for (let i = rightGap; i > insertPos; i--) {
                gappedData[i] = gappedData[i - 1];
            }
            gappedData[insertPos] = key;
            target = insertPos;
            shiftStart = insertPos + 1;
            shiftEnd = rightGap;
        } else {
            // Shift the run [leftGap+1, insertPos-1] one cell to the left
            shifts = leftDist;
            for (let i = leftGap; i < insertPos - 1; i++) {
                gappedData[i] = gappedData[i + 1];
            }
            gappedData[insertPos - 1] = key;
            target = insertPos - 1;
            shiftStart = leftGap;
            shiftEnd = insertPos - 2;
        }

        setTimeout(() => {
            highlightSlot('gapped-array-vis', target, 'highlight-insert');
            for (let i = shiftStart; i <= shiftEnd; i++) {
                highlightSlot('gapped-array-vis', i, 'highlight-shift');
            }
        }, 50);
        return shifts;
    }

    function highlightSlot(containerId, index, className) {
        const container = document.getElementById(containerId);
        const slots = container.querySelectorAll('.array-slot');
        if (slots[index]) {
            slots[index].classList.add(className);
            setTimeout(() => slots[index].classList.remove(className), 800);
        }
    }

    function updateDensity() {
        const filled = gappedData.filter(v => v !== null).length;
        document.getElementById('gapped-density').textContent =
            Math.round(filled / GAPPED_SIZE * 100) + '%';
    }

    function pickUniqueKey() {
        // Retry until we find a key not already in either array so that every
        // click produces a visible insert (not a silent duplicate no-op).
        for (let tries = 0; tries < 100; tries++) {
            const key = Math.floor(Math.random() * 99) + 1;
            if (packedArray.indexOf(key) === -1 && gappedData.indexOf(key) === -1) {
                return key;
            }
        }
        return null;
    }

    function doInsert() {
        const key = pickUniqueKey();
        if (key === null) return;
        const ps = insertPacked(key);
        const gs = insertGapped(key);
        totalPackedShifts += ps;
        totalGappedShifts += gs;
        insertCount++;
        document.getElementById('packed-shifts').textContent = totalPackedShifts;
        document.getElementById('gapped-shifts').textContent = totalGappedShifts;
        updateDensity();
        renderArray('packed-array', packedArray, false);
        renderArray('gapped-array-vis', gappedData, true);
        shiftsHistory.packed.push(totalPackedShifts);
        shiftsHistory.gapped.push(totalGappedShifts);
        shiftsHistory.labels.push(insertCount);
        updateShiftsChart();
    }

    document.getElementById('btn-insert-both').addEventListener('click', doInsert);
    document.getElementById('btn-insert-10').addEventListener('click', () => {
        for (let i = 0; i < 10; i++) setTimeout(doInsert, i * 150);
    });
    document.getElementById('btn-reset-arrays').addEventListener('click', () => {
        packedArray = [...INITIAL_KEYS];
        initGappedArray();
        totalPackedShifts = 0;
        totalGappedShifts = 0;
        insertCount = 0;
        shiftsHistory = { packed: [0], gapped: [0], labels: [0] };
        document.getElementById('packed-shifts').textContent = '0';
        document.getElementById('gapped-shifts').textContent = '0';
        renderArray('packed-array', packedArray, false);
        renderArray('gapped-array-vis', gappedData, true);
        updateDensity();
        updateShiftsChart();
    });

    // Initial render
    renderArray('packed-array', packedArray, false);
    renderArray('gapped-array-vis', gappedData, true);
    updateDensity();

    // Shifts chart
    const shiftsCtx = document.getElementById('chart-shifts').getContext('2d');
    const shiftsChart = new Chart(shiftsCtx, {
        type: 'line',
        data: {
            labels: shiftsHistory.labels,
            datasets: [
                {
                    label: 'Packed Array',
                    data: shiftsHistory.packed,
                    borderColor: '#ef4444',
                    backgroundColor: 'rgba(239,68,68,0.1)',
                    fill: true, tension: 0.3, pointRadius: 2
                },
                {
                    label: 'Gapped Array (ALEX)',
                    data: shiftsHistory.gapped,
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16,185,129,0.1)',
                    fill: true, tension: 0.3, pointRadius: 2
                }
            ]
        },
        options: {
            responsive: true,
            plugins: { legend: { position: 'top' } },
            scales: {
                x: { title: { display: true, text: 'Number of Inserts' } },
                y: { title: { display: true, text: 'Cumulative Shifts' }, beginAtZero: true }
            }
        }
    });

    function updateShiftsChart() {
        shiftsChart.data.labels = shiftsHistory.labels;
        shiftsChart.data.datasets[0].data = shiftsHistory.packed;
        shiftsChart.data.datasets[1].data = shiftsHistory.gapped;
        shiftsChart.update();
    }
}

// ============================================================
// 2. MODEL-BASED SEARCH DEMO
// ============================================================
function initModelSearchDemo() {
    const canvas = document.getElementById('canvas-model-search');
    const ctx = canvas.getContext('2d');

    // Generate data with slight non-linearity
    let goodModel = true;
    let keys = [];
    let positions = [];
    const N = 60;

    function generateData() {
        keys = [];
        positions = [];
        for (let i = 0; i < N; i++) {
            // Slightly non-linear CDF
            const k = i * 1.7 + Math.random() * 0.5;
            keys.push(Math.round(k * 10) / 10);
            positions.push(i);
        }
    }
    generateData();

    function getModel() {
        // Fit linear model
        const n = keys.length;
        let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
        for (let i = 0; i < n; i++) {
            sumX += keys[i]; sumY += positions[i];
            sumXY += keys[i] * positions[i];
            sumXX += keys[i] * keys[i];
        }
        let a = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
        let b = (sumY - a * sumX) / n;
        if (!goodModel) {
            a *= 0.7; b += N * 0.15; // Intentionally bad model
        }
        return { a, b };
    }

    let searchState = null;
    let searchSteps = [];
    let currentStep = -1;

    function drawLegend(ctx, x, y, items) {
        ctx.save();
        ctx.font = '12px Inter, sans-serif';
        ctx.textBaseline = 'middle';
        let cursor = x;
        const rowY = y + 10;
        for (const it of items) {
            ctx.strokeStyle = it.color;
            ctx.fillStyle = it.color;
            ctx.lineWidth = 2.5;
            if (it.dash) {
                ctx.setLineDash(it.dash);
                ctx.beginPath();
                ctx.moveTo(cursor, rowY); ctx.lineTo(cursor + 22, rowY);
                ctx.stroke();
                ctx.setLineDash([]);
            } else {
                ctx.beginPath();
                ctx.arc(cursor + 11, rowY, 5, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.fillStyle = '#d1d5db';
            ctx.textAlign = 'left';
            ctx.fillText(it.label, cursor + 28, rowY);
            cursor += 28 + ctx.measureText(it.label).width + 20;
        }
        ctx.restore();
    }

    function describeStep(step) {
        if (!step) return '';
        switch (step.type) {
            case 'predict':
                return `Step 0 \u2014 Linear model predicts position ${step.pos}. Now start exponential search from here.`;
            case 'exp':
                return `Exponential phase \u2014 doubling radius to ${step.radius}, bracket = [${step.lo}, ${step.hi}]. Keep doubling until the target is contained.`;
            case 'binary':
                return `Binary phase \u2014 bracket narrowed to [${step.lo}, ${step.hi}], probe mid = ${step.mid}. Halve the interval each iteration.`;
            case 'found':
                return `Done \u2014 true position is ${step.pos}. Model prediction was off by ${Math.abs((searchState ? searchState.pred : 0) - step.pos)} slot(s).`;
        }
        return '';
    }

    function predict(model, key) {
        return Math.round(model.a * key + model.b);
    }

    function exponentialSearch(model, targetKey) {
        const pred = Math.max(0, Math.min(N - 1, predict(model, targetKey)));
        const steps = [{ type: 'predict', pos: pred, radius: 0 }];

        let lo, hi;
        let radius = 1;
        if (pred < N && keys[pred] !== undefined && keys[pred] < targetKey) {
            lo = pred;
            hi = Math.min(pred + radius, N - 1);
            while (hi < N - 1 && keys[hi] < targetKey) {
                steps.push({ type: 'exp', lo, hi, radius });
                radius *= 2;
                lo = hi;
                hi = Math.min(pred + radius, N - 1);
            }
            steps.push({ type: 'exp', lo, hi, radius });
        } else {
            hi = pred;
            lo = Math.max(pred - radius, 0);
            while (lo > 0 && keys[lo] > targetKey) {
                steps.push({ type: 'exp', lo, hi, radius });
                radius *= 2;
                hi = lo;
                lo = Math.max(pred - radius, 0);
            }
            steps.push({ type: 'exp', lo, hi, radius });
        }

        // Binary search phase
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            steps.push({ type: 'binary', lo, hi, mid });
            if (keys[mid] < targetKey) lo = mid + 1;
            else hi = mid;
        }
        steps.push({ type: 'found', pos: lo });
        return { steps, pred, actual: lo };
    }

    function drawSearch(highlightStep) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const cw = rect.width;
        const ch = rect.height;
        canvas.width = cw * dpr;
        canvas.height = ch * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);

        const pad = { top: 70, right: 40, bottom: 58, left: 60 };
        const plotW = cw - pad.left - pad.right;
        const plotH = ch - pad.top - pad.bottom;

        const minK = keys[0], maxK = keys[N - 1];
        const scaleX = k => pad.left + (k - minK) / (maxK - minK) * plotW;
        const scaleY = p => pad.top + plotH - (p / (N - 1)) * plotH;

        // Grid
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        for (let i = 0; i <= 5; i++) {
            const y = pad.top + (plotH / 5) * i;
            ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(cw - pad.right, y); ctx.stroke();
        }
        for (let i = 0; i <= 5; i++) {
            const x = pad.left + (plotW / 5) * i;
            ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + plotH); ctx.stroke();
        }

        // Axes
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(pad.left, pad.top); ctx.lineTo(pad.left, pad.top + plotH); ctx.lineTo(cw - pad.right, pad.top + plotH); ctx.stroke();

        // Real-data CDF: a dashed blue polyline through the actual (key, position) pairs.
        // This is the curve the model is trying to approximate.
        ctx.strokeStyle = 'rgba(96,165,250,0.75)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
            const x = scaleX(keys[i]);
            const y = scaleY(positions[i]);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Data points on top of the CDF line
        ctx.fillStyle = '#3b82f6';
        for (let i = 0; i < N; i++) {
            ctx.beginPath();
            ctx.arc(scaleX(keys[i]), scaleY(positions[i]), 5, 0, Math.PI * 2);
            ctx.fill();
        }

        // Model line
        const model = getModel();
        ctx.strokeStyle = 'rgba(245,158,11,0.85)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([8, 5]);
        ctx.beginPath();
        const modelY0 = model.a * minK + model.b;
        const modelY1 = model.a * maxK + model.b;
        ctx.moveTo(scaleX(minK), scaleY(modelY0));
        ctx.lineTo(scaleX(maxK), scaleY(modelY1));
        ctx.stroke();
        ctx.setLineDash([]);

        // Axis labels
        ctx.fillStyle = '#d1d5db';
        ctx.font = '14px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Key Value', cw / 2, ch - 8);
        ctx.save();
        ctx.translate(16, ch / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('Position', 0, 0);
        ctx.restore();

        // Inline legend along the top of the canvas
        drawLegend(ctx, pad.left, 12, [
            { color: '#3b82f6', dash: [4, 4], label: 'Real data CDF (true key\u2192pos)' },
            { color: '#f59e0b', dash: [8, 5], label: 'Linear model  pos = a\u00B7key + b' },
            { color: '#8b5cf6', dash: null,   label: 'Model prediction' },
            { color: '#10b981', dash: null,   label: 'Actual position (found)' }
        ]);

        if (!searchState) return;

        const step = highlightStep >= 0 ? highlightStep : searchSteps.length - 1;
        const s = searchSteps[Math.min(step, searchSteps.length - 1)];

        // Draw search range
        if (s.type === 'exp' || s.type === 'binary') {
            const lo = s.lo, hi = s.hi;
            ctx.fillStyle = s.type === 'exp' ? 'rgba(245,158,11,0.12)' : 'rgba(6,182,212,0.12)';
            const x1 = scaleX(keys[Math.max(0, lo)]);
            const x2 = scaleX(keys[Math.min(N - 1, hi)]);
            const rangeW = Math.max(x2 - x1, 8);
            ctx.fillRect(x1, pad.top, rangeW, plotH);

            ctx.strokeStyle = s.type === 'exp' ? '#f59e0b' : '#06b6d4';
            ctx.lineWidth = 2.5;
            ctx.strokeRect(x1, pad.top, rangeW, plotH);

            // Label with background pill
            const rangeLabel = s.type === 'exp' ? `Exponential Search (radius = ${s.radius})` : `Binary Search [${lo}, ${hi}]`;
            ctx.font = 'bold 14px Inter, sans-serif';
            const rlW = ctx.measureText(rangeLabel).width;
            const rlX = (x1 + x1 + rangeW) / 2;
            const pillColor = s.type === 'exp' ? 'rgba(245,158,11,0.85)' : 'rgba(6,182,212,0.85)';
            ctx.fillStyle = pillColor;
            ctx.beginPath();
            const pillW = rlW + 20, pillH = 26, pillY = pad.top - 32;
            ctx.roundRect(rlX - pillW / 2, pillY, pillW, pillH, 13);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.fillText(rangeLabel, rlX, pillY + 18);

            if (s.type === 'binary' && s.mid !== undefined) {
                ctx.fillStyle = '#06b6d4';
                ctx.beginPath();
                ctx.arc(scaleX(keys[s.mid]), scaleY(s.mid), 7, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#fff';
                ctx.font = 'bold 11px Inter, sans-serif';
                ctx.fillText('mid', scaleX(keys[s.mid]), scaleY(s.mid) + 4);
            }
        }

        // Draw prediction marker
        ctx.fillStyle = '#8b5cf6';
        ctx.beginPath();
        const predX = scaleX(searchState.targetKey);
        const predY = scaleY(searchState.pred);
        ctx.arc(predX, predY, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(predX, predY, 14, 0, Math.PI * 2);
        ctx.stroke();
        // Label with background
        ctx.font = 'bold 14px Inter, sans-serif';
        const predLabel = `Predicted = ${searchState.pred}`;
        const plW = ctx.measureText(predLabel).width;
        ctx.fillStyle = 'rgba(139,92,246,0.85)';
        ctx.beginPath();
        ctx.roundRect(predX + 18, predY - 22, plW + 14, 24, 12);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'left';
        ctx.fillText(predLabel, predX + 25, predY - 4);

        // Draw actual position (found) and the vertical error bracket between
        // the model's prediction and the true position.
        if (s.type === 'found' || step >= searchSteps.length - 1) {
            const actualStep = searchSteps[searchSteps.length - 1];
            const ax = scaleX(keys[actualStep.pos] || searchState.targetKey);
            const ay = scaleY(actualStep.pos);

            // Error bracket: vertical double-headed line from (predX, predY) to (predX, ay)
            const errVal = Math.abs(searchState.pred - actualStep.pos);
            if (errVal > 0) {
                ctx.strokeStyle = 'rgba(244,114,182,0.9)';
                ctx.lineWidth = 2;
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(predX, predY);
                ctx.lineTo(predX, ay);
                ctx.stroke();
                ctx.setLineDash([]);
                // Arrow heads
                const dir = ay > predY ? 1 : -1;
                ctx.beginPath();
                ctx.moveTo(predX - 5, ay - dir * 6); ctx.lineTo(predX, ay); ctx.lineTo(predX + 5, ay - dir * 6);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(predX - 5, predY + dir * 6); ctx.lineTo(predX, predY); ctx.lineTo(predX + 5, predY + dir * 6);
                ctx.stroke();
                // Error label
                ctx.font = 'bold 12px Inter, sans-serif';
                const errLabel = `error = ${errVal}`;
                const elW = ctx.measureText(errLabel).width;
                const mid = (predY + ay) / 2;
                ctx.fillStyle = 'rgba(244,114,182,0.9)';
                ctx.beginPath();
                ctx.roundRect(predX - elW - 22, mid - 10, elW + 14, 20, 10);
                ctx.fill();
                ctx.fillStyle = '#fff';
                ctx.textAlign = 'left';
                ctx.fillText(errLabel, predX - elW - 15, mid + 4);
            }

            ctx.fillStyle = '#10b981';
            ctx.beginPath();
            ctx.arc(ax, ay, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#34d399';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(ax, ay, 15, 0, Math.PI * 2);
            ctx.stroke();
            // Found label with background
            ctx.font = 'bold 14px Inter, sans-serif';
            const foundLabel = `Actual = ${actualStep.pos}`;
            const flW = ctx.measureText(foundLabel).width;
            ctx.fillStyle = 'rgba(16,185,129,0.85)';
            ctx.beginPath();
            ctx.roundRect(ax + 20, ay - 22, flW + 14, 24, 12);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'left';
            ctx.fillText(foundLabel, ax + 27, ay - 4);
        }

        // Target key line
        ctx.strokeStyle = 'rgba(239,68,68,0.6)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        const tx = scaleX(searchState.targetKey);
        ctx.moveTo(tx, pad.top);
        ctx.lineTo(tx, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        // Key label pill
        ctx.font = 'bold 14px Inter, sans-serif';
        const keyLabel = `key = ${searchState.targetKey}`;
        const klW = ctx.measureText(keyLabel).width;
        ctx.fillStyle = 'rgba(239,68,68,0.85)';
        ctx.beginPath();
        ctx.roundRect(tx - (klW + 16) / 2, pad.top + plotH + 8, klW + 16, 26, 13);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(keyLabel, tx, pad.top + plotH + 27);

        // Step description banner just below the top legend
        const desc = describeStep(s);
        if (desc) {
            ctx.font = 'bold 13px Inter, sans-serif';
            ctx.textAlign = 'left';
            const descW = Math.min(ctx.measureText(desc).width + 20, cw - pad.left - pad.right);
            ctx.fillStyle = 'rgba(15,23,42,0.85)';
            ctx.strokeStyle = 'rgba(96,165,250,0.5)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(pad.left, pad.top - 28, descW, 22, 6);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#e5e7eb';
            ctx.fillText(desc, pad.left + 10, pad.top - 12);
        }
    }

    function doSearch() {
        const model = getModel();
        const idx = Math.floor(Math.random() * N);
        const targetKey = keys[idx];
        const result = exponentialSearch(model, targetKey);
        searchState = { targetKey, pred: result.pred, actual: result.actual };
        searchSteps = result.steps;
        currentStep = -1;

        document.getElementById('search-key-display').textContent = targetKey;
        document.getElementById('model-pred-display').textContent = result.pred;
        document.getElementById('actual-pos-display').textContent = result.actual;
        document.getElementById('search-iters-display').textContent = result.steps.length - 1;

        drawSearch(-1);
        addSearchDataPoint(Math.abs(result.pred - result.actual));
    }

    document.getElementById('btn-search-random').addEventListener('click', doSearch);
    document.getElementById('btn-search-step').addEventListener('click', () => {
        if (!searchState) { doSearch(); return; }
        currentStep = Math.min(currentStep + 1, searchSteps.length - 1);
        drawSearch(currentStep);
    });
    document.getElementById('btn-toggle-model-quality').addEventListener('click', () => {
        goodModel = !goodModel;
        const btn = document.getElementById('btn-toggle-model-quality');
        btn.textContent = goodModel ? 'Toggle Model Quality' : 'Model: Poor (click to fix)';
        btn.style.borderColor = goodModel ? '' : '#ef4444';
        drawSearch(-1);
    });

    // Initial draw
    drawSearch(-1);
    window.addEventListener('resize', () => drawSearch(currentStep));

    // Track recent prediction errors to drive the distribution chart below.
    let searchData = { errors: [] };

    function addSearchDataPoint(error) {
        searchData.errors.push(error);
        updateSearchCharts();
    }

    const errorCtx = document.getElementById('chart-model-error').getContext('2d');
    const errorChart = new Chart(errorCtx, {
        type: 'bar',
        data: {
            labels: ['0', '1', '2', '3', '4', '5+'],
            datasets: [{
                label: 'Frequency',
                data: [0, 0, 0, 0, 0, 0],
                backgroundColor: 'rgba(139,92,246,0.6)',
                borderColor: '#8b5cf6', borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            plugins: { legend: { display: false } },
            scales: {
                x: { title: { display: true, text: 'Model Prediction Error (positions)' } },
                y: { title: { display: true, text: 'Count' }, beginAtZero: true }
            }
        }
    });

    function updateSearchCharts() {
        const errBuckets = [0, 0, 0, 0, 0, 0];
        for (const e of searchData.errors) {
            if (e >= 5) errBuckets[5]++;
            else errBuckets[e]++;
        }
        errorChart.data.datasets[0].data = errBuckets;
        errorChart.update();
    }

    // Pre-populate with a few searches
    for (let i = 0; i < 5; i++) doSearch();
}

// ============================================================
// 3. ADAPTIVE RMI TREE DEMO
// ============================================================
function initAdaptiveTreeDemo() {
    const canvas = document.getElementById('canvas-tree');
    const ctx = canvas.getContext('2d');

    // Simplified RMI tree simulation
    let tree = null;
    let stats = { modelNodes: 0, dataNodes: 0, totalKeys: 0, depth: 0, sideways: 0, downward: 0 };
    let nodeEvolution = { labels: [0], model: [1], data: [4] };
    let totalInserted = 0;

    class ModelNode {
        constructor(level, children) {
            this.type = 'model';
            this.level = level;
            this.children = children || [];
            this.a = 1; this.b = 0;
        }
    }

    class DataNode {
        constructor(level, capacity) {
            this.type = 'data';
            this.level = level;
            this.keys = [];
            this.capacity = capacity || 30;
            this.numShifts = 0;
            this.numInserts = 0;
        }
        get density() { return this.keys.length / this.capacity; }
        get cost() { return this.numInserts > 0 ? this.numShifts / Math.max(1, this.numInserts) : 0; }
    }

    function initTree() {
        const root = new ModelNode(0);
        for (let i = 0; i < 4; i++) {
            root.children.push(new DataNode(1, 30));
        }
        tree = root;
        stats = { modelNodes: 1, dataNodes: 4, totalKeys: 0, depth: 2, sideways: 0, downward: 0 };
        totalInserted = 0;
        nodeEvolution = { labels: [0], model: [1], data: [4] };
    }
    initTree();

    function findDataNode(node, key, range) {
        if (node.type === 'data') return { node, range };
        const n = node.children.length;
        const idx = Math.max(0, Math.min(n - 1, Math.floor(key / (range / n))));
        const childRange = range / n;
        return findDataNode(node.children[idx], key - idx * childRange, childRange);
    }

    function insertKey(key) {
        const result = findDataNode(tree, key, 100);
        const dn = result.node;
        // Insert into data node
        const pos = dn.keys.findIndex(k => k > key);
        if (pos === -1) {
            dn.keys.push(key);
        } else {
            dn.numShifts += dn.keys.length - pos;
            dn.keys.splice(pos, 0, key);
        }
        dn.numInserts++;
        stats.totalKeys++;

        // Check if data node needs splitting
        if (dn.keys.length > dn.capacity * 0.9 || dn.cost > 15) {
            splitDataNode(dn);
        }
    }

    function splitDataNode(dn) {
        // Find parent
        const parentInfo = findParent(tree, dn);
        if (!parentInfo) return;

        const { parent, childIdx } = parentInfo;

        if (parent.children.length < 16) {
            // Sideways split
            stats.sideways++;
            const mid = Math.floor(dn.keys.length / 2);
            const newNode = new DataNode(dn.level, dn.capacity);
            newNode.keys = dn.keys.splice(mid);
            dn.numShifts = 0; dn.numInserts = 0;
            newNode.numShifts = 0; newNode.numInserts = 0;
            parent.children.splice(childIdx + 1, 0, newNode);
            stats.dataNodes++;
        } else {
            // Downward split
            stats.downward++;
            const newModel = new ModelNode(dn.level);
            const mid = Math.floor(dn.keys.length / 2);
            const left = new DataNode(dn.level + 1, dn.capacity);
            const right = new DataNode(dn.level + 1, dn.capacity);
            left.keys = dn.keys.slice(0, mid);
            right.keys = dn.keys.slice(mid);
            newModel.children = [left, right];
            parent.children[childIdx] = newModel;
            stats.modelNodes++;
            stats.dataNodes++; // +2 new - 1 old = +1
            stats.depth = Math.max(stats.depth, dn.level + 2);
        }
    }

    function findParent(node, target, idx) {
        if (node.type === 'data') return null;
        for (let i = 0; i < node.children.length; i++) {
            if (node.children[i] === target) return { parent: node, childIdx: i };
            if (node.children[i].type === 'model') {
                const result = findParent(node.children[i], target, i);
                if (result) return result;
            }
        }
        return null;
    }

    function computeDepth(node) {
        if (node.type === 'data') return 1;
        return 1 + Math.max(...node.children.map(computeDepth));
    }

    function drawTree() {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const cw = rect.width, ch = rect.height;
        canvas.width = cw * dpr;
        canvas.height = ch * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);

        const depth = computeDepth(tree);
        const legendH = 45;
        const levelH = (ch - legendH - 40) / Math.max(depth, 2);

        function getSubtreeWidth(node) {
            if (node.type === 'data') return 1;
            return node.children.reduce((s, c) => s + getSubtreeWidth(c), 0);
        }

        function drawNode(node, x, y, w) {
            if (node.type === 'model') {
                // Draw model node
                const nodeW = Math.max(70, Math.min(110, w * 0.6));
                const nodeH = 38;

                // Draw children first (edges behind nodes)
                const totalChildWidth = getSubtreeWidth(node);
                let cx = x - w / 2;
                const childPositions = [];
                for (const child of node.children) {
                    const childW = (getSubtreeWidth(child) / totalChildWidth) * w;
                    const childX = cx + childW / 2;
                    const childY = y + levelH;
                    childPositions.push({ child, childX, childY, childW });
                    cx += childW;
                }

                // Edges
                for (const cp of childPositions) {
                    ctx.strokeStyle = '#475569';
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(x, y + nodeH);
                    ctx.lineTo(cp.childX, cp.childY);
                    ctx.stroke();
                }

                // Model node box
                ctx.fillStyle = '#1e3a5f';
                ctx.strokeStyle = '#3b82f6';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.roundRect(x - nodeW / 2, y, nodeW, nodeH, 8);
                ctx.fill(); ctx.stroke();

                // Icon + label
                ctx.fillStyle = '#93c5fd';
                ctx.font = 'bold 14px Inter, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('Model', x, y + 24);

                // Draw children
                for (const cp of childPositions) {
                    drawNode(cp.child, cp.childX, cp.childY, cp.childW);
                }
            } else {
                // Draw data node
                const nodeW = Math.max(55, Math.min(90, w * 0.7));
                const nodeH = 42;
                const density = node.density;
                const hue = density > 0.85 ? 0 : density > 0.6 ? 35 : 145;
                const bgL = density > 0.85 ? 18 : density > 0.6 ? 18 : 15;
                const borderL = density > 0.85 ? 45 : density > 0.6 ? 50 : 45;

                ctx.fillStyle = `hsl(${hue}, 55%, ${bgL}%)`;
                ctx.strokeStyle = `hsl(${hue}, 65%, ${borderL}%)`;
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.roundRect(x - nodeW / 2, y, nodeW, nodeH, 6);
                ctx.fill(); ctx.stroke();

                // Key count text
                ctx.fillStyle = '#e5e7eb';
                ctx.font = 'bold 14px Inter, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText(node.keys.length + ' keys', x, y + 18);

                // Density bar
                const barW = nodeW - 12;
                const barH = 8;
                const barY = y + nodeH - 16;
                ctx.fillStyle = 'rgba(0,0,0,0.35)';
                ctx.beginPath();
                ctx.roundRect(x - barW / 2, barY, barW, barH, 4);
                ctx.fill();
                if (density > 0) {
                    ctx.fillStyle = `hsl(${hue}, 65%, ${borderL}%)`;
                    ctx.beginPath();
                    ctx.roundRect(x - barW / 2, barY, barW * Math.min(density, 1), barH, 4);
                    ctx.fill();
                }

                // Density percentage
                ctx.fillStyle = `hsl(${hue}, 50%, 70%)`;
                ctx.font = '11px Inter, sans-serif';
                ctx.fillText(Math.round(density * 100) + '%', x, y + nodeH - 2);
            }
        }

        drawNode(tree, cw / 2, 20, cw - 60);

        // Legend
        const legendY = ch - legendH + 10;
        const legendItems = [
            { color: '#1e3a5f', border: '#3b82f6', label: 'Model Node' },
            { color: 'hsl(145,55%,15%)', border: 'hsl(145,65%,45%)', label: 'Data (low density)' },
            { color: 'hsl(35,55%,18%)', border: 'hsl(35,65%,50%)', label: 'Data (medium)' },
            { color: 'hsl(0,55%,18%)', border: 'hsl(0,65%,45%)', label: 'Data (high density)' }
        ];
        const totalLegendW = legendItems.length * 180;
        let lx = (cw - totalLegendW) / 2;
        for (const item of legendItems) {
            ctx.fillStyle = item.color;
            ctx.strokeStyle = item.border;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect(lx, legendY, 18, 18, 4);
            ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#9ca3af';
            ctx.font = '13px Inter, sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(item.label, lx + 24, legendY + 14);
            lx += 180;
        }
    }

    function updateStats() {
        // Recount
        function countNodes(node) {
            if (node.type === 'data') return { model: 0, data: 1 };
            const counts = { model: 1, data: 0 };
            for (const child of node.children) {
                const c = countNodes(child);
                counts.model += c.model;
                counts.data += c.data;
            }
            return counts;
        }
        const counts = countNodes(tree);
        stats.modelNodes = counts.model;
        stats.dataNodes = counts.data;
        stats.depth = computeDepth(tree);

        document.getElementById('tree-model-nodes').textContent = stats.modelNodes;
        document.getElementById('tree-data-nodes').textContent = stats.dataNodes;
        document.getElementById('tree-total-keys').textContent = stats.totalKeys;
        document.getElementById('tree-depth').textContent = stats.depth;
        document.getElementById('tree-sideways').textContent = stats.sideways;
        document.getElementById('tree-downward').textContent = stats.downward;
    }

    function doTreeInsert(count, skewed) {
        for (let i = 0; i < count; i++) {
            let key;
            if (skewed) {
                // Hotspot in [20,30] range
                key = 20 + Math.random() * 10 + (Math.random() < 0.1 ? Math.random() * 70 : 0);
            } else {
                key = Math.random() * 100;
            }
            insertKey(key);
        }
        totalInserted += count;
        updateStats();
        drawTree();

        nodeEvolution.labels.push(totalInserted);
        nodeEvolution.model.push(stats.modelNodes);
        nodeEvolution.data.push(stats.dataNodes);
        updateNodeChart();
    }

    document.getElementById('btn-tree-insert').addEventListener('click', () => doTreeInsert(50, false));
    document.getElementById('btn-tree-insert-skewed').addEventListener('click', () => doTreeInsert(50, true));
    document.getElementById('btn-tree-reset').addEventListener('click', () => {
        initTree();
        updateStats();
        drawTree();
        nodeEvolution = { labels: [0], model: [1], data: [4] };
        updateNodeChart();
    });

    drawTree();
    updateStats();
    window.addEventListener('resize', drawTree);

    // Node evolution chart
    const nodeCtx = document.getElementById('chart-node-evolution').getContext('2d');
    const nodeChart = new Chart(nodeCtx, {
        type: 'line',
        data: {
            labels: nodeEvolution.labels,
            datasets: [
                {
                    label: 'Model Nodes',
                    data: nodeEvolution.model,
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59,130,246,0.1)',
                    fill: true, tension: 0.3, pointRadius: 3
                },
                {
                    label: 'Data Nodes',
                    data: nodeEvolution.data,
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16,185,129,0.1)',
                    fill: true, tension: 0.3, pointRadius: 3
                }
            ]
        },
        options: {
            responsive: true,
            plugins: { legend: { position: 'top' } },
            scales: {
                x: { title: { display: true, text: 'Total Keys Inserted' } },
                y: { title: { display: true, text: 'Node Count' }, beginAtZero: true }
            }
        }
    });

    function updateNodeChart() {
        nodeChart.data.labels = nodeEvolution.labels;
        nodeChart.data.datasets[0].data = nodeEvolution.model;
        nodeChart.data.datasets[1].data = nodeEvolution.data;
        nodeChart.update();
    }
}

// ============================================================
// Split Diagrams
// ============================================================
function drawSplitDiagrams() {
    drawSidewaysSplit();
    drawDownwardSplit();
}

function drawSidewaysSplit() {
    const canvas = document.getElementById('canvas-sideways');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const cw = rect.width, ch = rect.height;
    canvas.width = cw * dpr;
    canvas.height = ch * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const nodeW = 100, nodeH = 40, dataW = 70, dataH = 36, gap = 70;

    // ---- BEFORE (left side) ----
    const bx = cw * 0.22;
    const titleY = 16;
    ctx.fillStyle = '#9ca3af';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Before', bx, titleY);

    // Parent model node
    const parentY = 40;
    ctx.fillStyle = '#1e3a5f'; ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2;
    roundRectFill(ctx, bx - nodeW / 2, parentY, nodeW, nodeH, 8);
    ctx.fillStyle = '#93c5fd'; ctx.font = 'bold 15px Inter, sans-serif';
    ctx.fillText('Model Node', bx, parentY + 26);

    // Two data children
    const childY = parentY + nodeH + gap;
    const childSpan = 90;
    const c1x = bx - childSpan / 2, c2x = bx + childSpan / 2;

    // Edges
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(bx, parentY + nodeH); ctx.lineTo(c1x, childY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx, parentY + nodeH); ctx.lineTo(c2x, childY); ctx.stroke();

    // Full data node (red)
    ctx.fillStyle = '#4c1d1d'; ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2;
    roundRectFill(ctx, c1x - dataW / 2, childY, dataW, dataH, 6);
    ctx.fillStyle = '#fca5a5'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', c1x, childY + 16);
    ctx.font = '12px Inter, sans-serif';
    ctx.fillText('(FULL)', c1x, childY + 31);

    // Normal data node (green)
    ctx.fillStyle = '#14332a'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2;
    roundRectFill(ctx, c2x - dataW / 2, childY, dataW, dataH, 6);
    ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', c2x, childY + 22);

    // ---- ARROW ----
    const arrowX = cw * 0.5;
    const arrowY = parentY + nodeH + gap / 2 + 10;
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 32px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('\u2192', arrowX, arrowY);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('Sideways Split', arrowX, arrowY + 22);

    // ---- AFTER (right side) ----
    const ax = cw * 0.78;
    ctx.fillStyle = '#9ca3af';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('After', ax, titleY);

    // Expanded parent model node
    const eNodeW = 130;
    ctx.fillStyle = '#1e3a5f'; ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2;
    roundRectFill(ctx, ax - eNodeW / 2, parentY, eNodeW, nodeH, 8);
    ctx.fillStyle = '#93c5fd'; ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('Model (expanded)', ax, parentY + 26);

    // Three data children
    const aChildY = parentY + nodeH + gap;
    const aSpan = 130;
    const ac = [ax - aSpan / 2, ax, ax + aSpan / 2];

    // Edges
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
    for (const cx of ac) {
        ctx.beginPath(); ctx.moveTo(ax, parentY + nodeH); ctx.lineTo(cx, aChildY); ctx.stroke();
    }

    // Left child
    ctx.fillStyle = '#14332a'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2;
    roundRectFill(ctx, ac[0] - dataW / 2, aChildY, dataW, dataH, 6);
    ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', ac[0], aChildY + 22);

    // Middle child (NEW - highlighted)
    ctx.fillStyle = '#1a2e44'; ctx.strokeStyle = '#34d399'; ctx.lineWidth = 3;
    roundRectFill(ctx, ac[1] - dataW / 2, aChildY, dataW, dataH, 6);
    ctx.fillStyle = '#34d399'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', ac[1], aChildY + 16);
    ctx.font = '11px Inter, sans-serif';
    ctx.fillText('(NEW)', ac[1], aChildY + 30);
    // Dashed highlight
    ctx.strokeStyle = '#34d399'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    roundRectStroke(ctx, ac[1] - dataW / 2 - 4, aChildY - 4, dataW + 8, dataH + 8, 8);
    ctx.setLineDash([]);

    // Right child
    ctx.fillStyle = '#14332a'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2;
    roundRectFill(ctx, ac[2] - dataW / 2, aChildY, dataW, dataH, 6);
    ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', ac[2], aChildY + 22);
}

function drawDownwardSplit() {
    const canvas = document.getElementById('canvas-downward');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const cw = rect.width, ch = rect.height;
    canvas.width = cw * dpr;
    canvas.height = ch * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const nodeW = 100, nodeH = 40, dataW = 70, dataH = 36;

    // ---- BEFORE (left side) ----
    const bx = cw * 0.22;
    const titleY = 16;
    ctx.fillStyle = '#9ca3af';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Before', bx, titleY);

    // Parent model node
    const parentY = 36;
    ctx.fillStyle = '#1e3a5f'; ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2;
    roundRectFill(ctx, bx - nodeW / 2, parentY, nodeW, nodeH, 8);
    ctx.fillStyle = '#93c5fd'; ctx.font = 'bold 15px Inter, sans-serif';
    ctx.fillText('Model Node', bx, parentY + 26);

    // Full data node
    const dataY = parentY + nodeH + 50;
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(bx, parentY + nodeH); ctx.lineTo(bx, dataY); ctx.stroke();

    ctx.fillStyle = '#4c1d1d'; ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2;
    roundRectFill(ctx, bx - dataW / 2, dataY, dataW, dataH, 6);
    ctx.fillStyle = '#fca5a5'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', bx, dataY + 16);
    ctx.font = '12px Inter, sans-serif';
    ctx.fillText('(FULL)', bx, dataY + 31);

    // Annotation
    ctx.fillStyle = '#ef4444'; ctx.font = '13px Inter, sans-serif';
    ctx.fillText('Parent at max fanout', bx, dataY + dataH + 22);

    // ---- ARROW ----
    const arrowX = cw * 0.5;
    const arrowY = parentY + nodeH + 40;
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 32px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('\u2192', arrowX, arrowY);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('Downward Split', arrowX, arrowY + 22);

    // ---- AFTER (right side) ----
    const ax = cw * 0.78;
    ctx.fillStyle = '#9ca3af';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('After', ax, titleY);

    // Parent model node (same)
    ctx.fillStyle = '#1e3a5f'; ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2;
    roundRectFill(ctx, ax - nodeW / 2, parentY, nodeW, nodeH, 8);
    ctx.fillStyle = '#93c5fd'; ctx.font = 'bold 15px Inter, sans-serif';
    ctx.fillText('Model Node', ax, parentY + 26);

    // New model node (purple)
    const newModelY = parentY + nodeH + 45;
    const newModelW = 110;
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ax, parentY + nodeH); ctx.lineTo(ax, newModelY); ctx.stroke();

    ctx.fillStyle = '#2e1065'; ctx.strokeStyle = '#8b5cf6'; ctx.lineWidth = 2.5;
    roundRectFill(ctx, ax - newModelW / 2, newModelY, newModelW, nodeH, 8);
    ctx.fillStyle = '#c4b5fd'; ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('New Model Node', ax, newModelY + 26);
    // Dashed highlight
    ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    roundRectStroke(ctx, ax - newModelW / 2 - 4, newModelY - 4, newModelW + 8, nodeH + 8, 10);
    ctx.setLineDash([]);

    // Two data children
    const leafY = newModelY + nodeH + 40;
    const leafSpan = 90;
    const l1 = ax - leafSpan / 2, l2 = ax + leafSpan / 2;

    ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ax, newModelY + nodeH); ctx.lineTo(l1, leafY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax, newModelY + nodeH); ctx.lineTo(l2, leafY); ctx.stroke();

    ctx.fillStyle = '#14332a'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2;
    roundRectFill(ctx, l1 - dataW / 2, leafY, dataW, dataH, 6);
    ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', l1, leafY + 22);

    ctx.fillStyle = '#14332a'; ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2;
    roundRectFill(ctx, l2 - dataW / 2, leafY, dataW, dataH, 6);
    ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('Data', l2, leafY + 22);

    // +1 depth annotation
    ctx.fillStyle = '#10b981'; ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('+1 depth level', ax, leafY + dataH + 20);
}

function roundRectFill(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
}

function roundRectStroke(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.stroke();
}

// ============================================================
// 4. PERFORMANCE CHARTS
// ============================================================
function initPerformanceCharts() {
    const datasets = ['longitudes', 'longlat', 'lognormal', 'YCSB'];
    const colors = {
        ALEX:    { bg: 'rgba(59,130,246,0.7)',  border: '#3b82f6' },
        BTree:   { bg: 'rgba(239,68,68,0.6)',   border: '#ef4444' },
        'Learned Index': { bg: 'rgba(139,92,246,0.6)', border: '#8b5cf6' },
        ART:     { bg: 'rgba(245,158,11,0.6)',  border: '#f59e0b' }
    };

    // Read throughput (Mops/s) - based on paper results
    new Chart(document.getElementById('chart-read-throughput'), {
        type: 'bar',
        data: {
            labels: datasets,
            datasets: [
                { label: 'ALEX', data: [8.2, 7.8, 9.1, 6.5], ...colors.ALEX },
                { label: 'B+Tree', data: [2.0, 1.9, 2.2, 2.4], ...colors.BTree, backgroundColor: colors.BTree.bg },
                { label: 'Learned Index', data: [10.5, 9.8, 11.2, 8.0], ...colors['Learned Index'], backgroundColor: colors['Learned Index'].bg },
                { label: 'ART', data: [3.5, 3.2, 3.8, 3.1], ...colors.ART, backgroundColor: colors.ART.bg }
            ]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { position: 'top' },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw} Mops/s` } }
            },
            scales: {
                y: { title: { display: true, text: 'Mops/s' }, beginAtZero: true }
            }
        }
    });

    // Write-heavy throughput
    new Chart(document.getElementById('chart-write-throughput'), {
        type: 'bar',
        data: {
            labels: datasets,
            datasets: [
                { label: 'ALEX', data: [4.5, 4.2, 5.0, 3.8], ...colors.ALEX },
                { label: 'B+Tree', data: [2.1, 2.0, 2.3, 2.2], ...colors.BTree, backgroundColor: colors.BTree.bg },
                { label: 'ART', data: [2.8, 2.5, 3.0, 2.4], ...colors.ART, backgroundColor: colors.ART.bg }
            ]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { position: 'top' },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw} Mops/s` } }
            },
            scales: {
                y: { title: { display: true, text: 'Mops/s' }, beginAtZero: true }
            }
        }
    });

    // Mixed workload: throughput vs write ratio
    new Chart(document.getElementById('chart-mixed-workload'), {
        type: 'line',
        data: {
            labels: ['0%', '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%'],
            datasets: [
                {
                    label: 'ALEX',
                    data: [8.2, 7.5, 6.8, 6.2, 5.8, 5.4, 5.1, 4.8, 4.6, 4.4, 4.2],
                    borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.1)',
                    fill: true, tension: 0.4, pointRadius: 4, borderWidth: 3
                },
                {
                    label: 'B+Tree',
                    data: [2.0, 2.0, 2.0, 2.1, 2.1, 2.1, 2.1, 2.1, 2.1, 2.1, 2.1],
                    borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.05)',
                    fill: true, tension: 0.4, pointRadius: 4, borderWidth: 2
                },
                {
                    label: 'ART',
                    data: [3.5, 3.3, 3.2, 3.1, 3.0, 2.9, 2.9, 2.8, 2.8, 2.8, 2.8],
                    borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.05)',
                    fill: true, tension: 0.4, pointRadius: 4, borderWidth: 2
                }
            ]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { position: 'top' },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw} Mops/s` } }
            },
            scales: {
                x: { title: { display: true, text: 'Write Ratio' } },
                y: { title: { display: true, text: 'Throughput (Mops/s)' }, beginAtZero: true }
            }
        }
    });

    // Space efficiency
    new Chart(document.getElementById('chart-space'), {
        type: 'bar',
        data: {
            labels: ['ALEX', 'B+Tree', 'Learned Index\n(static)', 'ART'],
            datasets: [{
                label: 'Index Size (MB)',
                data: [620, 1050, 480, 2200],
                backgroundColor: ['rgba(59,130,246,0.7)', 'rgba(239,68,68,0.6)',
                                   'rgba(139,92,246,0.6)', 'rgba(245,158,11,0.6)'],
                borderColor: ['#3b82f6', '#ef4444', '#8b5cf6', '#f59e0b'],
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            plugins: { legend: { display: false } },
            scales: {
                y: { title: { display: true, text: 'MB' }, beginAtZero: true }
            }
        }
    });

    // Component breakdown - why ALEX is fast
    new Chart(document.getElementById('chart-component-breakdown'), {
        type: 'radar',
        data: {
            labels: [
                'Model Prediction\n(position accuracy)',
                'Insert Efficiency\n(avg shifts)',
                'Search Speed\n(iterations)',
                'Memory\nEfficiency',
                'Adaptivity\n(workload change)',
                'Scalability\n(large datasets)'
            ],
            datasets: [
                {
                    label: 'ALEX',
                    data: [85, 90, 88, 75, 95, 85],
                    borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.15)',
                    borderWidth: 2, pointRadius: 4,
                    pointBackgroundColor: '#3b82f6'
                },
                {
                    label: 'B+Tree',
                    data: [40, 60, 55, 50, 45, 70],
                    borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.08)',
                    borderWidth: 2, pointRadius: 4,
                    pointBackgroundColor: '#ef4444'
                },
                {
                    label: 'Static Learned Index',
                    data: [95, 20, 92, 90, 10, 80],
                    borderColor: '#8b5cf6', backgroundColor: 'rgba(139,92,246,0.08)',
                    borderWidth: 2, pointRadius: 4,
                    pointBackgroundColor: '#8b5cf6'
                }
            ]
        },
        options: {
            responsive: true,
            plugins: { legend: { position: 'top' } },
            scales: {
                r: {
                    beginAtZero: true, max: 100,
                    grid: { color: '#1e293b' },
                    angleLines: { color: '#1e293b' },
                    pointLabels: { font: { size: 10 }, color: '#9ca3af' },
                    ticks: { display: false }
                }
            }
        }
    });

    // Throughput over time (adaptive behavior)
    const timeLabels = [];
    const alexThroughput = [];
    const btreeThroughput = [];
    for (let t = 0; t < 100; t++) {
        timeLabels.push(t);
        // Simulate workload shift at t=30 (read-heavy -> write-heavy) and t=65 (back to read)
        let alexBase, btreeBase;
        if (t < 30) {
            alexBase = 7.5 + Math.random() * 1.5;
            btreeBase = 2.0 + Math.random() * 0.3;
        } else if (t < 35) {
            // ALEX adapts - brief dip
            alexBase = 4.5 + (t - 30) * 0.4 + Math.random() * 0.5;
            btreeBase = 2.0 + Math.random() * 0.3;
        } else if (t < 65) {
            alexBase = 5.0 + Math.random() * 0.8;
            btreeBase = 2.0 + Math.random() * 0.3;
        } else if (t < 70) {
            // ALEX adapts again
            alexBase = 5.5 + (t - 65) * 0.5 + Math.random() * 0.5;
            btreeBase = 2.0 + Math.random() * 0.3;
        } else {
            alexBase = 7.8 + Math.random() * 1.2;
            btreeBase = 2.0 + Math.random() * 0.3;
        }
        alexThroughput.push(Math.round(alexBase * 10) / 10);
        btreeThroughput.push(Math.round(btreeBase * 10) / 10);
    }

    const timeChart = new Chart(document.getElementById('chart-throughput-over-time'), {
        type: 'line',
        data: {
            labels: timeLabels,
            datasets: [
                {
                    label: 'ALEX',
                    data: alexThroughput,
                    borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.08)',
                    fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2
                },
                {
                    label: 'B+Tree',
                    data: btreeThroughput,
                    borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.05)',
                    fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2
                }
            ]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { position: 'top' },
                annotation: {}
            },
            scales: {
                x: { title: { display: true, text: 'Time (batch #)' } },
                y: { title: { display: true, text: 'Throughput (Mops/s)' }, beginAtZero: true }
            }
        }
    });

    // Add annotations as overlays via afterDraw plugin
    const annotationPlugin = {
        id: 'workloadAnnotation',
        afterDraw(chart) {
            const ctx = chart.ctx;
            const xScale = chart.scales.x;
            const yScale = chart.scales.y;

            function drawRegion(x1, x2, label, color) {
                const left = xScale.getPixelForValue(x1);
                const right = xScale.getPixelForValue(x2);
                const top = yScale.top;
                ctx.fillStyle = color;
                ctx.fillRect(left, top, right - left, 20);
                ctx.fillStyle = '#fff';
                ctx.font = '10px Inter, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText(label, (left + right) / 2, top + 14);
            }

            drawRegion(0, 30, 'Read-heavy', 'rgba(16,185,129,0.3)');
            drawRegion(30, 65, 'Write-heavy', 'rgba(239,68,68,0.3)');
            drawRegion(65, 99, 'Read-heavy', 'rgba(16,185,129,0.3)');
        }
    };
    timeChart.config.plugins = [annotationPlugin];
    timeChart.update();
}
