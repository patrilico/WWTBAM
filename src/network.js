'use strict';
const os = require('node:os');

const VIRTUAL = /virtual|vethernet|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|hamachi|tun|tap/i;

/** LAN IPv4 addresses, the one most likely to be reachable from phones and TVs first. */
function lanAddresses(interfaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const net of list || []) {
      if ((net.family !== 'IPv4' && net.family !== 4) || net.internal) continue;
      let score = 0;
      if (net.address.startsWith('192.168.')) score += 30;
      else if (net.address.startsWith('10.')) score += 20;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(net.address)) score += 10;
      if (net.address.startsWith('169.254.')) score -= 100;
      if (VIRTUAL.test(name)) score -= 50;
      if (/wi-?fi|wlan|ethernet|^en|^eth/i.test(name)) score += 5;
      found.push({ name, address: net.address, score });
    }
  }
  return found.sort((a, b) => b.score - a.score).map(({ name, address }) => ({ name, address }));
}

module.exports = { lanAddresses };
