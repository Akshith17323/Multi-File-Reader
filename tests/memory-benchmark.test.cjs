const test = require('node:test');
const assert = require('node:assert/strict');
const benchmark = require('../scripts/memory-benchmark.cjs');

const psOutput = [
  '  101     1   70656 /Applications/MultiReader.app/Contents/MacOS/MultiReader',
  '  102   101  165888 /Applications/MultiReader.app/Contents/Frameworks/MultiReader Helper.app/Contents/MacOS/MultiReader Helper --type=renderer --lang=en',
  '  103   101  139264 /Applications/MultiReader.app/Contents/Frameworks/MultiReader Helper.app/Contents/MacOS/MultiReader Helper --type=gpu-process',
  '  104   101    8396 /Applications/MultiReader.app/Contents/Frameworks/MultiReader Helper.app/Contents/MacOS/MultiReader Helper --type=utility --utility-sub-type=network.mojom.NetworkService',
  '  105   101   44032 /Applications/MultiReader.app/Contents/Frameworks/MultiReader Helper.app/Contents/MacOS/MultiReader Helper --type=utility --utility-sub-type=node.mojom.NodeService',
  '  201     1  382976 /System/Applications/Books.app/Contents/MacOS/Books',
  '  202     1  164864 /System/Applications/Preview.app/Contents/MacOS/Preview',
  '  203     1   40960 /System/Applications/TextEdit.app/Contents/MacOS/TextEdit',
  '  301     1  562176 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper --type=renderer',
].join('\n');

test('memory benchmark parses ps output and labels Electron and native processes', () => {
  const processes = benchmark.parsePsOutput(psOutput);
  assert.equal(processes.length, 9);
  assert.deepEqual(processes[0], {
    pid: 101,
    ppid: 1,
    rssKb: 70656,
    command: '/Applications/MultiReader.app/Contents/MacOS/MultiReader',
  });
  assert.deepEqual(
    processes.map(process => benchmark.classifyProcess(process.command)),
    ['MultiReader', 'Renderer', 'GPU', 'Network', 'Web Server', 'Books', 'Preview', 'TextEdit', 'Renderer'],
  );
});

test('memory benchmark presets and custom matches select the expected processes', () => {
  const processes = benchmark.parsePsOutput(psOutput);
  const labelsFor = options => {
    const patterns = benchmark.resolvePatterns(options);
    return processes.filter(process => patterns.some(pattern => pattern.test(process.command))).map(process => process.pid);
  };

  assert.deepEqual(labelsFor({ preset: 'multireader', matches: [] }), [101, 102, 103, 104, 105]);
  assert.deepEqual(labelsFor({ preset: 'native', matches: [] }), [201, 202, 203]);
  assert.deepEqual(labelsFor({ preset: 'chrome', matches: [] }), [301]);
  assert.deepEqual(labelsFor({ preset: null, matches: ['Preview\\.app', 'TextEdit\\.app'] }), [202, 203]);
  assert.throws(() => benchmark.parseArgs([]), /Choose --preset/);
  assert.throws(() => benchmark.parseArgs(['--preset', 'missing']), /Unknown preset/);
  assert.throws(() => benchmark.resolvePatterns(benchmark.parseArgs(['--match', '[bad'])), /Invalid pattern/);
});

test('memory benchmark summarizes medians and peaks per process and total', () => {
  const samples = [
    [
      { pid: 1, label: 'MultiReader', rssKb: 70000 },
      { pid: 2, label: 'Renderer', rssKb: 160000 },
    ],
    [
      { pid: 1, label: 'MultiReader', rssKb: 72000 },
      { pid: 2, label: 'Renderer', rssKb: 170000 },
    ],
    [
      { pid: 1, label: 'MultiReader', rssKb: 71000 },
      { pid: 2, label: 'Renderer', rssKb: 165000 },
    ],
  ];
  const summary = benchmark.summarizeSamples(samples);
  assert.equal(summary.sampleCount, 3);
  assert.deepEqual(summary.processes.map(process => [process.pid, process.medianKb, process.peakKb]), [
    [2, 165000, 170000],
    [1, 71000, 72000],
  ]);
  assert.equal(summary.totalMedianKb, 236000);
  assert.equal(summary.totalPeakKb, 242000);
});
