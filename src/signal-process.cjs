'use strict';

const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

// On Windows the spawn call itself can take seconds before it returns a
// ChildProcess. Keep that call and the owned process handle on the same worker.
function runChild({ executable, args, options }) {
  const child = require('node:child_process').spawn(executable, args, options);
  const send = message => parentPort.postMessage(message);
  child.once('spawn', () => send({ type: 'spawn', pid: child.pid }));
  child.on('error', error => send({ type: 'error', error, code: error.code }));
  child.once('exit', (code, signal) => send({ type: 'exit', code, signal }));
  child.once('close', (code, signal) => {
    send({ type: 'close', code, signal });
    parentPort.close();
  });
  if (child.stdin) {
    child.stdout.on('data', data => send({ type: 'stdout', data }));
    child.stderr.on('data', data => send({ type: 'stderr', data }));
    child.stdin.on('error', error => send({ type: 'stdin-error', error }));
  }
  parentPort.on('message', message => {
    switch (message.type) {
      case 'kill': child.kill(); break;
      case 'write':
        child.stdin.write(message.data, error => send({ type: 'written', error }));
        break;
      case 'end': child.stdin.end(); break;
    }
  });
}

class SignalProcess extends EventEmitter {
  constructor(executable, args, options) {
    super();
    this.exitCode = null;
    this.closed = false;
    this.worker = new Worker(__filename, { workerData: { executable, args, options } });
    if (options.stdio !== 'ignore') {
      this.stdout = new PassThrough();
      this.stderr = new PassThrough();
      this.stdin = new Writable({
        write: (data, encoding, callback) => {
          if (this.closed) return callback(new Error('Signal 窗口组件管道已关闭'));
          // Writable calls _write serially until its callback acknowledges it.
          this.pendingWrite = callback;
          this.worker.postMessage({ type: 'write', data });
        },
        final: callback => {
          if (!this.closed) this.worker.postMessage({ type: 'end' });
          callback();
        }
      });
    }
    this.worker.on('message', message => {
      switch (message.type) {
        case 'spawn': this.pid = message.pid; this.emit('spawn'); break;
        case 'exit': this.exitCode = message.code; this.emit('exit', message.code, message.signal); break;
        case 'close': this.finish(message.code, message.signal); break;
        case 'error':
          if (message.code) message.error.code = message.code;
          this.emit('error', message.error);
          break;
        case 'stdout': this.stdout.write(message.data); break;
        case 'stderr': this.stderr.write(message.data); break;
        case 'written': this.finishWrite(message.error); break;
        case 'stdin-error': this.stdin.destroy(message.error); break;
      }
    });
    this.worker.on('error', error => this.emit('error', error));
    this.worker.once('exit', code => {
      if (this.closed) return;
      // The worker reports the real child's exit/close first on orderly paths.
      this.emit('error', new Error('Signal 进程启动线程意外退出（' + code + '）'));
      this.finish(null, null);
    });
  }

  finishWrite(error) {
    const callback = this.pendingWrite;
    this.pendingWrite = null;
    if (callback) callback(error);
  }

  finish(code, signal) {
    this.closed = true;
    this.finishWrite(new Error('Signal 窗口组件管道已关闭'));
    this.stdout?.end();
    this.stderr?.end();
    this.emit('close', code, signal);
  }

  kill() {
    if (this.closed) return false;
    this.worker.postMessage({ type: 'kill' });
    return true;
  }
}

if (!isMainThread && require.main === module) runChild(workerData);

module.exports = { spawnSignalProcess: (executable, args, options) => new SignalProcess(executable, args, options) };
