const WebSocket = require('ws');

const ws = new WebSocket('ws://localhost:8887/ws');
let errors = [];
const TOTAL = 200;

function check(label, condition) {
  if (!condition) {
    errors.push(label);
    console.error('  FAIL:', label);
  }
}

function sendAndWait(action, extra) {
  return new Promise((resolve) => {
    ws.once('message', (data) => resolve(JSON.parse(data.toString())));
    ws.send(JSON.stringify({ action, ...extra }));
  });
}

async function run() {
  // Wait for hello
  await new Promise((resolve) => { ws.once('message', resolve); });
  console.log('Connected. Starting stress test with', TOTAL, 'inserts...');

  // Reset first
  await sendAndWait('reset');

  let splitSeen = false;
  let maxDataNodes = 0;
  let maxModelNodes = 0;

  for (let i = 0; i < TOTAL; i++) {
    const action = i % 3 === 0 ? 'insert_skew' : 'insert_uniform';
    const res = await sendAndWait(action);

    check(`insert[${i}] action`, res.action === 'insert_result');
    check(`insert[${i}] tree_path length>0`, res.tree_path && res.tree_path.length > 0);
    check(`insert[${i}] data_node keys`, res.data_node && Array.isArray(res.data_node.keys) && res.data_node.keys.length > 0);
    check(`insert[${i}] exp_search`, res.exponential_search && typeof res.exponential_search.predicted_pos === 'number');
    check(`insert[${i}] tree`, res.tree && Array.isArray(res.tree.data_nodes));
    check(`insert[${i}] stats keys`, res.stats && res.stats.num_keys > 0);

    const dn = res.tree.data_nodes.length;
    const mn = res.tree.model_nodes.length;
    if (dn > maxDataNodes) maxDataNodes = dn;
    if (mn > maxModelNodes) maxModelNodes = mn;
    if (mn > 0) splitSeen = true;

    if ((i + 1) % 50 === 0) {
      console.log(`  ${i + 1}/${TOTAL} inserts done — ${mn} model, ${dn} data nodes, ${res.stats.num_keys} keys`);
    }
  }

  // Lookups after inserts
  console.log('Running 20 lookups...');
  for (let i = 0; i < 20; i++) {
    const res = await sendAndWait('lookup');
    check(`lookup[${i}] action`, res.action === 'lookup_result');
    check(`lookup[${i}] tree_path`, res.tree_path && res.tree_path.length > 0);
    check(`lookup[${i}] data_node`, res.data_node && Array.isArray(res.data_node.keys));
    check(`lookup[${i}] exp_search`, res.exponential_search);
  }

  // get_stats
  const stats = await sendAndWait('get_stats');
  check('get_stats num_keys', stats.stats && stats.stats.num_keys === 210);
  console.log(`Final stats: ${stats.stats.num_keys} keys, ${stats.stats.num_inserts} inserts`);

  // Reset and verify clean state
  const resetRes = await sendAndWait('reset');
  check('reset action', resetRes.action === 'reset_ok');
  check('reset 10 keys', resetRes.stats.num_keys === 10);
  check('reset 1 data node', resetRes.tree.data_nodes.length === 1);

  console.log('\n=== STRESS TEST RESULTS ===');
  console.log(`Inserts: ${TOTAL}, Max model nodes: ${maxModelNodes}, Max data nodes: ${maxDataNodes}`);
  console.log(`Splits observed: ${splitSeen}`);
  if (errors.length === 0) {
    console.log('ALL CHECKS PASSED');
  } else {
    console.log(`${errors.length} FAILURES:`);
    errors.forEach(e => console.log('  ' + e));
  }

  ws.close();
  process.exit(errors.length > 0 ? 1 : 0);
}

ws.on('open', () => run().catch(err => { console.error('Error:', err); process.exit(1); }));
ws.on('error', (err) => { console.error('WS error:', err.message); process.exit(1); });
