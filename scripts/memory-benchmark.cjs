#!/usr/bin/env node
// Repeatable macOS memory benchmark: samples resident memory (RSS) per process.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const PRESETS = {
  multireader: {
    description: 'Packaged MultiReader app',
    matches: ['/MultiReader\\.app/'],
  },
  native: {
    description: 'Apple Books, Preview, and TextEdit',
    matches: ['/Books\\.app/', '/Preview\\.app/', '/TextEdit\\.app/'],
  },
  chrome: {
    description: 'Google Chrome renderer processes (one per tab)',
    matches: ['/Google Chrome\\.app/.*--type=renderer'],
  },
};

function parseArgs(argv) {
  const options = { preset: null, matches: [], samples: 10, interval: 1, wait: false, help: false };

  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inlineValue;
    if (arg.startsWith('--') && arg.includes('=')) {
      const split = arg.indexOf('=');
      inlineValue = arg.slice(split + 1);
      arg = arg.slice(0, split);
    }
    const value = () => {
      if (inlineValue !== undefined) return inlineValue;
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };

    switch (arg) {
      case '--preset': {
        const preset = value();
        if (!PRESETS[preset]) {
          throw new Error(`Unknown preset "${preset}". Choose one of: ${Object.keys(PRESETS).join(', ')}`);
        }
        options.preset = preset;
        break;
      }
      case '--match':
        options.matches.push(value());
        break;
      case '--samples': {
        const samples = Number(value());
        if (!Number.isInteger(samples) || samples < 1) throw new Error('--samples must be a positive integer');
        options.samples = samples;
        break;
      }
      case '--interval': {
        const interval = Number(value());
        if (!Number.isFinite(interval) || interval <= 0) throw new Error('--interval must be a positive number of seconds');
        options.interval = interval;
        break;
      }
      case '--wait':
        options.wait = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!options.help && !options.preset && options.matches.length === 0) {
    throw new Error('Choose --preset <name> or pass at least one --match <regex>');
  }

  return options;
}

function resolvePatterns(options) {
  const sources = [];
  if (options.preset) sources.push(...PRESETS[options.preset].matches);
  sources.push(...options.matches);

  return sources.map(source => {
    try {
      return new RegExp(source);
    } catch (error) {
      throw new Error(`Invalid pattern "${source}": ${error.message}`);
    }
  });
}

function parsePsOutput(output) {
  return output
    .split('\n')
    .map(line => {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      if (!match) return null;
      return {
        pid: Number(match[1]),
        ppid: Number(match[2]),
        rssKb: Number(match[3]),
        command: match[4],
      };
    })
    .filter(Boolean);
}

function ancestorPids(processes, pid) {
  const byPid = new Map(processes.map(process => [process.pid, process]));
  const ancestors = new Set();
  let current = pid;
  while (current && !ancestors.has(current)) {
    ancestors.add(current);
    current = byPid.get(current)?.ppid;
  }
  return ancestors;
}

function classifyProcess(command) {
  if (/--type=renderer\b/.test(command)) return 'Renderer';
  if (/--type=gpu-process\b/.test(command)) return 'GPU';
  if (/--type=utility\b/.test(command)) {
    if (/NetworkService/.test(command)) return 'Network';
    if (/NodeService/.test(command)) return 'Web Server';
    return 'Utility';
  }

  const app = command.match(/\/([^/]+)\.app\//);
  if (app) return app[1];

  const executable = command.split(/\s+/)[0];
  return path.basename(executable) || executable;
}

function readProcesses() {
  const result = spawnSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`ps failed: ${result.stderr.trim()}`);
  return parsePsOutput(result.stdout);
}

function sampleProcesses(patterns) {
  const processes = readProcesses();
  const excluded = ancestorPids(processes, process.pid);
  return processes
    .filter(process => !excluded.has(process.pid) && patterns.some(pattern => pattern.test(process.command)))
    .map(process => ({
      pid: process.pid,
      label: classifyProcess(process.command),
      rssKb: process.rssKb,
    }));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function summarizeSamples(samples) {
  const perPid = new Map();
  const totals = [];

  for (const sample of samples) {
    let totalKb = 0;
    for (const process of sample) {
      totalKb += process.rssKb;
      let entry = perPid.get(process.pid);
      if (!entry) {
        entry = { pid: process.pid, label: process.label, values: [] };
        perPid.set(process.pid, entry);
      }
      entry.label = process.label;
      entry.values.push(process.rssKb);
    }
    totals.push(totalKb);
  }

  const processes = [...perPid.values()]
    .map(entry => ({
      pid: entry.pid,
      label: entry.label,
      medianKb: median(entry.values),
      peakKb: Math.max(...entry.values),
    }))
    .sort((a, b) => b.medianKb - a.medianKb);

  return {
    processes,
    totalMedianKb: median(totals),
    totalPeakKb: Math.max(...totals),
    sampleCount: samples.length,
  };
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function waitForEnter() {
  if (!process.stdin.isTTY) throw new Error('--wait needs an interactive terminal');
  await new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Open the benchmark files, then press Enter to start sampling… ', () => {
      rl.close();
      resolve();
    });
  });
}

function toMb(kb) {
  return (kb / 1024).toFixed(1);
}

function printHelp() {
  console.log(`Usage: npm run benchmark:memory -- [options]

Samples resident memory (RSS) per process on macOS and reports medians.

Options:
  --preset <name>    multireader | native | chrome
  --match <regex>    Match process command lines (repeatable)
  --samples <n>      Number of samples (default: 10)
  --interval <sec>   Seconds between samples (default: 1)
  --wait             Wait for Enter before sampling, so files can be opened
  -h, --help         Show this help

Examples:
  npm run benchmark:memory -- --preset multireader --wait
  npm run benchmark:memory -- --preset native --wait
  npm run benchmark:memory -- --preset chrome --wait
  npm run benchmark:memory -- --match "Electron" --samples 5`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (process.platform !== 'darwin') {
    throw new Error('This benchmark uses macOS ps memory accounting; run it on macOS.');
  }

  const patterns = resolvePatterns(options);
  if (options.wait) await waitForEnter();

  const samples = [];
  for (let i = 0; i < options.samples; i++) {
    if (i > 0) await sleep(options.interval * 1000);
    samples.push(sampleProcesses(patterns));
  }

  const summary = summarizeSamples(samples);
  if (summary.processes.length === 0) {
    throw new Error('No matching processes found. Open the files in the app first, or check --match.');
  }

  const description = options.preset ? PRESETS[options.preset].description : 'custom process matches';
  console.log(`Memory benchmark: ${description}`);
  console.log(`Samples: ${options.samples} every ${options.interval}s (median RSS, shared memory counted per process)`);
  console.log('');
  console.log(`${'Process'.padEnd(18)} ${'PID'.padEnd(8)} ${'Median MB'.padStart(10)} ${'Peak MB'.padStart(9)}`);
  for (const process of summary.processes) {
    console.log(`${process.label.padEnd(18)} ${String(process.pid).padEnd(8)} ${toMb(process.medianKb).padStart(10)} ${toMb(process.peakKb).padStart(9)}`);
  }
  console.log('-'.repeat(48));
  console.log(`${'Total'.padEnd(18)} ${''.padEnd(8)} ${toMb(summary.totalMedianKb).padStart(10)} ${toMb(summary.totalPeakKb).padStart(9)}`);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  PRESETS,
  parseArgs,
  resolvePatterns,
  parsePsOutput,
  ancestorPids,
  classifyProcess,
  summarizeSamples,
};
