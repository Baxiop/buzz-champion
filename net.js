// Salon chiffré sur deux relais MQTT publics en parallèle : si l'un tombe, l'autre suffit.
const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const enc = new TextEncoder(), dec = new TextDecoder();
const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join('');
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const str = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };

function packet(type, body) {
  const len = []; let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); len.push(n ? d | 128 : d); } while (n);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = type; out.set(len, 1); out.set(body, 1 + len.length);
  return out;
}

class Broker {
  constructor(url, topic, onData, onUp) {
    Object.assign(this, { url, topic, onData, onUp, up: false, wait: 800 });
    this.open();
    setInterval(() => {
      if (this.ws?.readyState === 1) this.ws.send(new Uint8Array([0xC0, 0]));
      if (this.up && Date.now() - this.last > 35000) this.ws.close();
    }, 12000);
  }
  open() {
    const ws = this.ws = new WebSocket(this.url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    let buf = new Uint8Array(0);
    this.last = Date.now();
    const giveUp = setTimeout(() => { if (!this.up) ws.close(); }, 9000);
    ws.onopen = () => ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, 40, ...str('bc' + rnd(16))]));
    ws.onmessage = e => {
      this.last = Date.now();
      const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length);
      all.set(buf); all.set(add, buf.length); buf = all;
      for (;;) {
        if (buf.length < 2) return;
        let len = 0, mul = 1, i = 1, b;
        do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        const type = buf[0] >> 4, body = buf.slice(i, i + len);
        buf = buf.slice(i + len);
        if (type === 2) { if (body[1]) return ws.close(); ws.send(packet(0x82, [0, 1, ...str(this.topic), 0])); }
        else if (type === 9) { this.up = true; this.wait = 800; this.onUp(); }
        else if (type === 3) this.onData(body.slice(2 + (body[0] << 8 | body[1])));
      }
    };
    ws.onclose = () => {
      clearTimeout(giveUp);
      if (this.ws !== ws) return;
      this.up = false; this.onUp();
      setTimeout(() => this.open(), this.wait);
      this.wait = Math.min(this.wait * 1.7, 8000);
    };
  }
  send(data) {
    if (!this.up || this.ws.readyState !== 1) return;
    const t = str(this.topic), body = new Uint8Array(t.length + data.length);
    body.set(t); body.set(data, t.length);
    this.ws.send(packet(0x30, body));
  }
}

export async function openRoom(room, onMsg, onUp) {
  const topic = 'bzc/' + [...(await sha('topic|' + room)).slice(0, 14)].map(b => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.importKey('raw', await sha('key|' + room), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const seen = new Set();
  let chain = Promise.resolve(), out = Promise.resolve();
  const onData = data => {
    // Les 12 premiers octets (vecteur unique) servent aussi à écarter le doublon de l'autre relais
    const id = String.fromCharCode(...data.slice(0, 12));
    if (data.length < 28 || data.length > 60000 || seen.has(id)) return;
    seen.add(id); if (seen.size > 600) seen.delete(seen.values().next().value);
    chain = chain.then(async () => {
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12));
        onMsg(JSON.parse(dec.decode(plain)));
      } catch (e) { if (e.name !== 'OperationError') console.error(e); }
    });
  };
  const brokers = BROKERS.map(u => new Broker(u, topic, onData, () => onUp(brokers.some(b => b.up))));
  return {
    send(msg) {
      const text = enc.encode(JSON.stringify(msg));
      out = out.then(async () => {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text));
        const data = new Uint8Array(12 + c.length); data.set(iv); data.set(c, 12);
        brokers.forEach(b => b.send(data));
      });
    },
  };
}
export { rnd };
