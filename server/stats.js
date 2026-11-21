'use strict';

const fs = require('fs');
const os = require('os');

let prevCpuTimes = null;

function sampleCpuTimes() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

function getCpuPercent() {
  const curr = sampleCpuTimes();
  if (!prevCpuTimes) {
    prevCpuTimes = curr;
    return 0;
  }
  const idleDiff = curr.idle - prevCpuTimes.idle;
  const totalDiff = curr.total - prevCpuTimes.total;
  prevCpuTimes = curr;
  if (totalDiff <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)));
}

function getLanAddresses(port) {
  const ifaces = os.networkInterfaces();
  const list = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const lower = name.toLowerCase();
        // Prioritize Wi-Fi / WLAN / Ethernet over virtual adapters (WSL, Hyper-V, VirtualBox, Docker)
        let priority = 50;
        if (lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan') || lower.includes('wireless')) {
          priority = 100;
        } else if (lower.includes('ethernet') || lower.includes('eth') || lower.includes('en')) {
          priority = 80;
        } else if (lower.includes('rndis') || lower.includes('tether') || lower.includes('cellular')) {
          priority = 35;
        }
        if (
          addr.address.startsWith('169.254.') ||
          lower.includes('vethernet') ||
          lower.includes('virtual') ||
          lower.includes('docker') ||
          lower.includes('vbox') ||
          lower.includes('wsl') ||
          lower.includes('tailscale')
        ) {
          priority = 10;
        }
        list.push({
          interface: name,
          address: addr.address,
          url: `http://${addr.address}:${port}`,
          priority,
        });
      }
    }
  }
  list.sort((a, b) => b.priority - a.priority);
  return list;
}

function getDiskPercent() {
  try {
    if (typeof fs.statfsSync === 'function') {
      const rootPath = process.platform === 'win32' ? (process.env.SystemDrive || 'C:') + '\\' : '/';
      const st = fs.statfsSync(rootPath);
      if (st && st.blocks > 0) {
        const used = st.blocks - st.bfree;
        return Math.max(0, Math.min(100, Math.round((used / st.blocks) * 100)));
      }
    }
  } catch (_) {}
  return 0;
}

function getSystemStats() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const memPercent = Math.round((usedMem / totalMem) * 100);
  const cpuPercent = getCpuPercent();
  const diskPercent = getDiskPercent();

  return {
    cpuPercent,
    memPercent,
    diskPercent,
    usedMemGB: +(usedMem / (1024 ** 3)).toFixed(1),
    totalMemGB: +(totalMem / (1024 ** 3)).toFixed(1),
    uptimeSec: Math.floor(os.uptime()),
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    timestamp: Date.now(),
  };
}

// Prime initial CPU sample
prevCpuTimes = sampleCpuTimes();

module.exports = {
  getSystemStats,
  getLanAddresses,
};
