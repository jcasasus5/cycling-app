import test from "node:test";
import assert from "node:assert/strict";
import { FtmsTrainer } from "../static/ftms-trainer.js";

function trainer(write, onTimeout) {
  const client = new FtmsTrainer({ onTimeout });
  client.device = { gatt: { connected: true } };
  client.indoorBikeData = {};
  client.controlPoint = { writeValueWithResponse: write };
  return client;
}

function confirm(client, opcode) {
  client.handleControlPointResponse(new DataView(Uint8Array.of(0x80, opcode, 1).buffer));
}

test("unconfirmed grade is retried and never cached as accepted", async () => {
  let timeouts = 0;
  let writes = 0;
  const client = trainer(() => writes++, () => timeouts++);
  await assert.rejects(client.setGrade(8), /no confirmó/);
  assert.equal(timeouts, 2);
  assert.equal(client.lastGrade, null);
  client.controlPoint.writeValueWithResponse = () => {
    writes++;
    confirm(client, 0x11);
  };
  await client.setGrade(8);
  await client.setGrade(8);
  assert.equal(writes, 3);
  assert.equal(client.lastGrade, 8);
});

test("FTMS indications serialize writes and newer grades supersede queued ones", async () => {
  const writes = [];
  const client = trainer(value => writes.push(value instanceof DataView ? value.getInt16(3, true) : value[0]));
  const start = client.start();
  const first = client.setGrade(8);
  const latest = client.setGrade(-3);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [7]);
  confirm(client, 7);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [7, -300]);
  confirm(client, 0x11);
  await Promise.all([start, first, latest]);
  assert.equal(client.lastGrade, -3);
});

test("a disconnect clears pending commands and notifies only once", async () => {
  const client = trainer(() => {});
  let drops = 0;
  client.onDisconnect = () => drops++;
  const grade = client.setGrade(9);
  await new Promise(resolve => setImmediate(resolve));
  client.handleDisconnect();
  client.handleDisconnect();
  await assert.rejects(grade, /desconectado/);
  assert.equal(drops, 1);
  assert.equal(client.pendingResponses.size, 0);
  assert.equal(client.lastGrade, null);
});
