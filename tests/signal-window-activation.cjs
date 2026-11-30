'use strict';
// Windows only. Starts independent host/client test HWNDs on a desktop that is
// never activated. No Flyme profile, global mouse/keyboard input or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { build } = require('../scripts/signal/build-window-host.cjs');
const { SignalWindowHost } = require('../src/signal-window.cjs');
const root = path.resolve(__dirname, '..');

function run(exe, args) {
  const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr || r.stdout || exe);
  return r.stdout;
}

async function scenario(output, helperExe) {
  const probe = path.join(output, 'ActivationProbe.exe');
  const clients = [];
  let helper;
  const result = {};
  const response = stream => once(stream, 'line', { signal: AbortSignal.timeout(25000) }).then(([s]) => JSON.parse(s));
  async function peer(mode) {
    const child = spawn(probe, [mode], { stdio: ['pipe','pipe','inherit'], windowsHide: true });
    clients.push(child);
    const lines = createInterface({ input: child.stdout });
    const { window, other } = await response(lines);
    return { handle: String(window), pid: child.pid, other, lines, send(command) {
      const reply = response(lines);
      child.stdin.write(command+'\n');
      return reply;
    }};
  }
  const snapshot = target => JSON.parse(run(probe, ['inspect', target.handle, String(target.pid)]));
  try {
    const host = await peer('host'), signal = await peer('client');
    helper = new SignalWindowHost({ executable: helperExe, parent: host });
    assert.ok((await helper.attach('signal', {handle:signal.handle,pid:signal.pid})).isolated);
    assert.ok((await helper.visible('signal', true)).visible);
    const initial = await host.send('main');
    assert.ok(initial.activated);
    const stalled = await signal.send('stall');
    const recovered = response(signal.lines);
    assert.ok(stalled.focused);
    const ownInput = snapshot(host);
    assert.equal(ownInput.imeOwner, Number(host.handle));
    assert.equal(snapshot(signal).imeOwner, Number(host.handle), 'focused embedded client must exercise the cross-process IME owner');
    await delay(5500);
    assert.ok((await helper.visible('signal', false)).isolated);
    const parked = snapshot(signal);
    assert.ok(parked.root && parked.root !== Number(host.handle));
    assert.equal(parked.imeOwner, parked.root, 'a hidden client IME must follow its parking window');
    assert.deepEqual(snapshot(host), ownInput, 'parking another account must not modify the host IME');
    const leave = await host.send('alternate'), back = await host.send('main');
    assert.ok(leave.activated && leave.deactivations > initial.deactivations, 'host must receive WM_ACTIVATE inactive');
    assert.ok(back.activated && back.activations > leave.activations, 'host must reactivate');
    const resumed = await recovered;
    assert.ok(!resumed.visible);
    assert.ok(back.at < resumed.at, 'host activation must finish while the child is still stalled');
    Object.assign(result, { stallMs: resumed.at-stalled.at, hostReactivatedDuringStallMs: back.at-stalled.at });
    await helper.visible('signal', true);
    assert.equal(snapshot(signal).imeOwner, Number(host.handle), 'returning account must recover its IME owner');
    assert.deepEqual(await signal.send('context'), {focused:true,inputContext:true});
    await helper.visible('signal', false);
    await helper.detach('signal');
    assert.equal(snapshot(signal).imeOwner, Number(signal.handle), 'detaching restores the independent client owner');
    assert.deepEqual(snapshot(host), ownInput);
    // A separate popup can legitimately take ownership. Leave that current
    // owner alone even across hide/show and detach.
    await helper.attach('signal',{handle:signal.handle,pid:signal.pid});
    await helper.visible('signal',true);
    assert.equal((await signal.send('other-owner')).owner, signal.other);
    await helper.visible('signal',false);
    await helper.visible('signal',true);
    await helper.detach('signal');
    assert.equal(snapshot(signal).imeOwner, signal.other);
    result.passed = true;
  } catch(error) {
    result.error = error.stack;
    throw error;
  } finally {
    fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2)+'\n');
    // Keep the host alive while the simulated client finishes its bounded
    // stall. A failing negative control must also release its owned helper.
    try {
      for (const child of clients.slice(1)) {
        if(child.exitCode!==null)continue;
        const ended=once(child,'exit');child.stdin.end('quit\n');await ended;
      }
      await helper?.close();
    } finally {
      if(clients[0]?.exitCode===null)clients[0].stdin.end('quit\n');
    }
  }
}

async function main() {
  if(process.argv[2]==='--inside')return scenario(process.argv[3],process.argv[4]);
  const base = path.join(root,'output','signal-window-activation');
  fs.mkdirSync(base,{recursive:true});
  const output = fs.mkdtempSync(path.join(base,'run-'));
  const helper = process.argv[2] ? fs.realpathSync(process.argv[2]) : build(output);
  const probe = path.join(output,'ActivationProbe.exe');
  const framework = path.join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319');
  run(path.join(framework,'csc.exe'),['/nologo','/target:exe','/platform:x64','/out:'+probe,
    '/reference:'+path.join(framework,'System.Web.Extensions.dll'),path.join(__dirname,'fixtures','signal-window-activation.cs')]);
  console.log('Evidence:',output);
  const report=path.join(output,'result.json');
  try {run(probe,['desktop',process.execPath,__filename,'--inside',output,helper]);}
  catch(error) {if(fs.existsSync(report))console.error(fs.readFileSync(report,'utf8'));throw error;}
  console.log(fs.readFileSync(report,'utf8'));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
