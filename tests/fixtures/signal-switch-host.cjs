'use strict';
// Loaded only as the isolated test app's entry point. Real Flyme owns the
// child processes, WebSocket, native helper, account selection and shutdown.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const config = JSON.parse(fs.readFileSync(process.env.FLYME_SWITCH_TEST_PLAN, 'utf8'));
assert.equal(path.resolve(process.env.FREE_REBUILD_DATA_DIR), config.data);
const load = (name) => require(path.join(config.source, 'src', name));
if (config.update?.feedURL) {
  const feed = new URL(config.update.feedURL);
  assert.equal(feed.origin, 'http://127.0.0.1:' + feed.port);
  const component = load('signal-component.cjs');
  const ProductionStore = component.SignalComponentStore;
  component.SignalComponentStore = class extends ProductionStore {
    constructor(options) {
      assert.equal(path.dirname(options.directory),config.data);
      super({...options,localFeedDirectory:undefined,feedURL:feed.href});
    }
  };
}
const processes = load('signal-process.cjs'),
  spawn = processes.spawnSignalProcess;
processes.spawnSignalProcess = function (exe, args, options) {
  const account = options.env?.FLYME_SIGNAL_ACCOUNT_ID;
  if (!account) return spawn(exe, args, options);
  const dir = options.env.FLYME_SIGNAL_DATA_DIR;
  assert.equal(path.dirname(dir), path.join(config.data, 'signal'));
  if (account === config.update?.closedAccount) {
    const folder=path.join(config.data,'signal-components') + path.sep;
    assert.ok(fs.realpathSync(exe).startsWith(folder) && path.basename(exe)==='Signal.exe');
    const version=JSON.parse(fs.readFileSync(path.join(path.dirname(exe),'resources/app.asar/package.json'))).version;
    const child=spawn(exe,args,options);
    child.once('spawn',()=>{globalThis.switchTestPackagedLaunch={pid:child.pid,exe,version};});
    return child;
  }
  assert.ok(Object.hasOwn(config.clients, account), 'unexpected test account');
  const client = config.clients[account];
  let upstream = config.upstream;
  let runtime = exe;
  if (exe !== config.signalExecutable) {
    // The packaged app rejects CI endpoints. Run the corresponding official CI
    // entry after verifying that Flyme selected the installed, identical code.
    assert.ok(config.update?.upstream);
    const components = path.join(config.data, 'signal-components') + path.sep;
    assert.ok(fs.realpathSync(exe).startsWith(components));
    assert.equal(path.basename(exe),'Signal.exe');
    upstream = config.update.upstream;
    const archive = path.join(path.dirname(exe),'resources','app.asar');
    for (const file of ['package.json',...load('signal-runtime.cjs').BUNDLES]) {
      const packed = fs.readFileSync(path.join(archive,file));
      const source = fs.readFileSync(path.join(upstream,file));
      if (file==='package.json') assert.equal(JSON.parse(packed).version, JSON.parse(source).version);
      else assert.ok(packed.equals(source),'Installed candidate differs from CI client: '+file);
    }
    runtime = path.join(upstream,'node_modules/electron/dist/electron.exe');
  }
  const child = spawn(runtime, [path.join(upstream, 'ci.js'), '--remote-debugging-port=0'], {
    ...options,
    cwd: upstream,
    env: {
      ...options.env,
      NODE_ENV: 'development',
      MOCK_TEST: 'true',
      SIGNAL_CI_CONFIG: JSON.stringify({ ...client, storagePath: dir }),
    },
  });
  if (config.update) {
    globalThis.switchTestVersions ??= new Map();
    child.once('spawn',()=>globalThis.switchTestVersions.set(account,{
      version:JSON.parse(fs.readFileSync(path.join(upstream,'package.json'))).version,pid:child.pid
    }));
  }
  return child;
};
const { SignalLocalBridge } = load('signal-bridge.cjs'),
  start = SignalLocalBridge.prototype.start;
if (config.update?.feedURL) {
  const register = SignalLocalBridge.prototype.register;
  SignalLocalBridge.prototype.register = function(account,...rest) {
    const result = register.call(this,account,...rest);
    const gate = globalThis.switchTestReopening;
    if (gate && Object.hasOwn(config.clients,account)) {
      const bind = result.bindProcess;
      result.bindProcess = pid => {
        if (gate.released) return bind(pid);
        gate.waiting.push(()=>bind(pid));
      };
    }
    return result;
  };
}
SignalLocalBridge.prototype.start = function () {
  globalThis.switchTestBridge = this;
  return start.call(this);
};
require(path.join(config.source, 'src/main.cjs'));
