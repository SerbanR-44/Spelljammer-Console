'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const crypto = require('node:crypto');
const { server, startServer, rooms } = require('../server');

function maskedTextFrame(value) {
  const payload = Buffer.from(JSON.stringify(value));
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, 0x80 | payload.length]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  }
  const encoded = Buffer.alloc(payload.length);
  for (let index = 0; index < payload.length; index += 1) encoded[index] = payload[index] ^ mask[index % 4];
  return Buffer.concat([header, mask, encoded]);
}

function readFrame(buffer) {
  if (buffer.length < 2) return null;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (buffer.length < offset + length) return null;
  return { message: JSON.parse(buffer.subarray(offset, offset + length).toString('utf8')), rest: buffer.subarray(offset + length) };
}

test('browser protocol creates a room and returns the synchronized DM state', async t => {
  await new Promise((resolve, reject) => {
    startServer(0, resolve);
    server.once('error', reject);
  });
  const { port } = server.address();
  const socket = net.createConnection({ host: '127.0.0.1', port });
  t.after(() => {
    socket.destroy();
    server.closeAllConnections();
    server.close();
  });
  const key = crypto.randomBytes(16).toString('base64');
  let buffer = Buffer.alloc(0);
  let upgraded = false;
  const reply = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for room creation.')), 3000);
    socket.once('error', reject);
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        assert.match(buffer.subarray(0, end).toString('utf8'), /^HTTP\/1\.1 101 Switching Protocols/);
        buffer = buffer.subarray(end + 4);
        upgraded = true;
      }
      let frame;
      while ((frame = readFrame(buffer))) {
        buffer = frame.rest;
        if (frame.message.type === 'server:ready') {
          socket.write(maskedTextFrame({ type: 'room:create', requestId: 'create-test', name: 'Dungeon Master', shipName: 'Integration Wren', dmPin: '2468' }));
        } else if (frame.message.type === 'reply' && frame.message.requestId === 'create-test') {
          clearTimeout(timer);
          resolve(frame.message);
          return;
        }
      }
    });
    socket.write([
      'GET /ws HTTP/1.1',
      `Host: 127.0.0.1:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
      '\r\n'
    ].join('\r\n'));
  });
  assert.equal(reply.ok, true);
  assert.match(reply.room.code, /^[A-Z0-9]{5}$/);
  assert.equal(reply.room.state.ship.name, 'Integration Wren');
  assert.equal(reply.room.player.name, 'Dungeon Master');
  assert.equal(rooms.has(reply.room.code), true);
});
