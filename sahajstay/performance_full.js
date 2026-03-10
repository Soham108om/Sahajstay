/**
 * performance_full.js — Advanced Statistical Performance Analyzer
 * Author: Research-Optimized Version
 * 
 * Run: node performance_full.js
 */

const axios = require("axios");
const { performance } = require("perf_hooks");
const fs = require("fs");
const path = require("path");
const { ChartJSNodeCanvas } = require("chartjs-node-canvas");
const createCsvWriter = require("csv-writer").createObjectCsvWriter;

// ----------------- CONFIG -----------------
const SUPABASE_URL = "https://dbprtcxqmiowuprijzsu.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRicHJ0Y3hxbWlvd3VwcmlqenN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTQ0ODExODUsImV4cCI6MjA3MDA1NzE4NX0.6BAP1cRefJfSEvlCOKBEww9nx4HzJY5BsDsh1pGPKiQ"; // Replace this!

const endpoints = [
  `${SUPABASE_URL}/rest/v1/properties`,
  `${SUPABASE_URL}/rest/v1/tenants`,
  `${SUPABASE_URL}/rest/v1/users`
];

const headers = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`
};

const ITERATIONS = 30;
const CONCURRENCY = 5;
const TIMEOUT_MS = 8000;
const OUT_DIR = path.join(process.cwd(), `perf_results_${new Date().toISOString().replace(/[:.]/g, "-")}`);
const CHART_DIR = path.join(OUT_DIR, "charts");
fs.mkdirSync(CHART_DIR, { recursive: true });

const WIDTH = 1000, HEIGHT = 600;
const chartJSNodeCanvas = new ChartJSNodeCanvas({ width: WIDTH, height: HEIGHT, backgroundColour: "white" });
const sanitize = s => s.replace(/[^a-z0-9]/gi, "_");

// ----------------- STATS HELPERS -----------------
function percentile(arr, p) {
  const sorted = [...arr].sort((a,b)=>a-b);
  const idx = Math.floor((p/100) * sorted.length);
  return sorted[idx];
}

function mean(arr){return arr.reduce((a,b)=>a+b,0)/arr.length;}
function stdDev(arr){const m=mean(arr);return Math.sqrt(arr.map(x=>(x-m)**2).reduce((a,b)=>a+b)/arr.length);}
function variance(arr){const m=mean(arr);return arr.map(x=>(x-m)**2).reduce((a,b)=>a+b)/arr.length;}
function skewness(arr){const m=mean(arr);const s=stdDev(arr);return arr.map(x=>((x-m)/s)**3).reduce((a,b)=>a+b)/arr.length;}
function kurtosis(arr){const m=mean(arr);const s=stdDev(arr);return arr.map(x=>((x-m)/s)**4).reduce((a,b)=>a+b)/arr.length - 3;}

// ----------------- MAIN TEST FUNCTION -----------------
async function timedGet(url) {
  const start = performance.now();
  try {
    const res = await axios.get(url, { timeout: TIMEOUT_MS, headers });
    return { ok: true, status: res.status, latency: performance.now() - start };
  } catch (err) {
    return { ok: false, status: err.response ? err.response.status : null, latency: performance.now() - start };
  }
}

async function testEndpoint(url) {
  console.log(`\n▶ Testing ${url}`);
  const latencies = [];
  let success = 0, fail = 0;
  const start = performance.now();

  let done = 0;
  while (done < ITERATIONS) {
    const batch = Math.min(CONCURRENCY, ITERATIONS - done);
    const results = await Promise.all(Array.from({length:batch},()=>timedGet(url)));
    for (const r of results) {
      latencies.push(r.latency);
      if (r.ok && r.status >= 200 && r.status < 300) success++;
      else fail++;
    }
    done += batch;
  }

  const totalTime = (performance.now() - start)/1000;
  const μ = mean(latencies);
  const σ = stdDev(latencies);
  const σ2 = variance(latencies);
  const p50 = percentile(latencies,50);
  const p95 = percentile(latencies,95);
  const p99 = percentile(latencies,99);
  const errorRate = (fail / ITERATIONS) * 100;
  const reliability = 100 - errorRate;
  const cv = (σ / μ) * 100;
  const skew = skewness(latencies);
  const kurt = kurtosis(latencies);
  const rps = ITERATIONS / totalTime;

  console.log(`   ↳ avg: ${μ.toFixed(2)} ms | std: ${σ.toFixed(2)} | p95: ${p95.toFixed(2)} | err: ${errorRate.toFixed(1)}% | rps: ${rps.toFixed(2)}`);

  return { url, mean: μ, std: σ, variance: σ2, p50, p95, p99, errorRate, reliability, cv, skew, kurt, rps, latencies };
}

// ----------------- CHARTS -----------------
async function drawBar(title, labels, data, yLabel, fileName) {
  const config = {
    type: "bar",
    data: {
      labels,
      datasets: [{ label: yLabel, data, backgroundColor: "rgba(0,123,255,0.6)", borderColor: "rgba(0,123,255,1)", borderWidth: 1 }]
    },
    options: {
      plugins: { title: { display: true, text: title, color: "black", font: { size: 18 } } },
      scales: { x: { ticks: { color: "black" }, grid: { color: "#ddd" } }, y: { ticks: { color: "black" }, grid: { color: "#eee" } } }
    }
  };
  const buffer = await chartJSNodeCanvas.renderToBuffer(config);
  fs.writeFileSync(path.join(CHART_DIR,fileName), buffer);
}

async function drawLine(title, labels, data, fileName) {
  const config = {
    type: "line",
    data: { labels, datasets: [{ label: "Latency (ms)", data, borderColor: "rgba(75,192,192,1)", tension: 0.2, fill: false }] },
    options: {
      plugins: { title: { display: true, text: title, color: "black" } },
      scales: { x: { ticks: { color: "black" }, grid: { color: "#ddd" } }, y: { ticks: { color: "black" }, grid: { color: "#eee" } } }
    }
  };
  const buffer = await chartJSNodeCanvas.renderToBuffer(config);
  fs.writeFileSync(path.join(CHART_DIR,fileName), buffer);
}

async function drawHistogram(title, data, fileName) {
  const bins = 10;
  const max = Math.max(...data), min = Math.min(...data);
  const step = (max-min)/bins;
  const buckets = Array(bins).fill(0);
  for (const x of data) {
    const i = Math.min(Math.floor((x-min)/step), bins-1);
    buckets[i]++;
  }
  const labels = buckets.map((_,i)=>`${(min+step*i).toFixed(1)}-${(min+step*(i+1)).toFixed(1)}`);
  const config = {
    type: "bar",
    data: { labels, datasets: [{ label: "Count", data: buckets, backgroundColor: "rgba(255,159,64,0.6)" }] },
    options: { plugins: { title: { display: true, text: title, color: "black" } }, scales: { x: { ticks: { color: "black" } }, y: { ticks: { color: "black" } } } }
  };
  const buffer = await chartJSNodeCanvas.renderToBuffer(config);
  fs.writeFileSync(path.join(CHART_DIR,fileName), buffer);
}

// ----------------- SAVE -----------------
async function saveResults(results){
  const csvWriter = createCsvWriter({
    path: path.join(OUT_DIR,"summary.csv"),
    header: Object.keys(results[0]).filter(k=>k!=="latencies").map(k=>({id:k,title:k}))
  });
  await csvWriter.writeRecords(results);
  fs.writeFileSync(path.join(OUT_DIR,"summary.json"), JSON.stringify(results,null,2));

  const labels = results.map(r=>r.url);
  await drawBar("Average Latency (ms)", labels, results.map(r=>r.mean), "Latency (ms)", "avg_latency.png");
  await drawBar("Error & Reliability (%)", labels, results.map(r=>r.errorRate), "Error Rate (%)", "error_reliability.png");
  await drawBar("Throughput (req/sec)", labels, results.map(r=>r.rps), "Req/Sec", "throughput.png");
  await drawBar("95th Percentile Latency", labels, results.map(r=>r.p95), "Latency (ms)", "percentile_latency.png");

  for (const r of results) {
    const x = Array.from({length:r.latencies.length},(_,i)=>i+1);
    await drawLine(`Latency Trace — ${r.url}`, x, r.latencies, `trace_${sanitize(r.url)}.png`);
    await drawHistogram(`Latency Distribution — ${r.url}`, r.latencies, `histogram_${sanitize(r.url)}.png`);
  }
}

// ----------------- MAIN -----------------
(async ()=>{
  console.log("🚀 Starting Advanced Supabase Performance Evaluation …");
  const results = [];
  for (const ep of endpoints) results.push(await testEndpoint(ep));
  await saveResults(results);
  console.log(`\n✅ Completed — results saved in: ${OUT_DIR}`);
})();
