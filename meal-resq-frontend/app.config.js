const os = require('os');
const appJson = require('./app.json');

function getLocalLanIp() {
  try {
    const interfaces = os.networkInterfaces();
    const candidates = [];
    for (const name of Object.keys(interfaces)) {
      const lowerName = name.toLowerCase();
      if (lowerName.includes('virtual') || lowerName.includes('vmware') || lowerName.includes('vbox') || lowerName.includes('wsl') || lowerName.includes('hyper-v') || lowerName.includes('loopback')) {
        continue;
      }
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address) {
          candidates.push({ name: lowerName, address: iface.address });
        }
      }
    }
    const wifi = candidates.find(c => c.name.includes('wi-fi') || c.name.includes('wifi') || c.name.includes('wlan'));
    if (wifi) return wifi.address;
    if (candidates.length > 0) return candidates[0].address;
  } catch (e) {}
  return null;
}

const lanIp = getLocalLanIp();

module.exports = {
  ...appJson,
  expo: {
    ...appJson.expo,
    extra: {
      ...(appJson.expo?.extra || {}),
      lanIp,
    },
  },
};
