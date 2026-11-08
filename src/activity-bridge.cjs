'use strict';
const { randomUUID } = require('node:crypto');

const MESSAGE_TYPES = new Set(['chat','audio','ptt','image','album','video','document','sticker','location','vcard','multi_vcard','order','product','groups_v4','list','list_response','buttons_response','hsm','interactive','native_flow','poll_creation','scheduled_event_creation']);
const NATIVE_STATES = new Set(['','CONNECTED','CONFLICT','DEPRECATED_VERSION','OPENING','PAIRING','PROXYBLOCK','SMB_TOS_BLOCK','TIMEOUT','TOS_BLOCK','UNLAUNCHED','UNPAIRED','UNPAIRED_IDLE']);
const REASONS = new Set(['','inspection-or-disabled','origin-unconfirmed','token-unconfirmed','module-unavailable','event-contract-unavailable','main-world-unavailable','sync-pending','initial-collection-unconfirmed','dedup-capacity-reached','event-queue-overflow','pending-capacity-reached','dedup-storage-unavailable','event-counter-overflow','some-events-unconfirmed']);
const FAILURE_REASONS = new Set(['initial-collection-unconfirmed','dedup-capacity-reached','event-queue-overflow','pending-capacity-reached','dedup-storage-unavailable','event-counter-overflow']);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));

// A capability per registered WA page, independent of the currently opened chat.
// No endpoint permits reading text, contacts, drafts, or choosing an IPC target.
class ActivityBridge {
  constructor({ ipcMain, views, getAccount, isReadOnly = () => false, onMessage = () => {}, onState = () => {} }) {
    Object.assign(this, { views, getAccount, isReadOnly, onMessage, onState });
    this.registrations = new WeakMap(); this.closed = false;
    ipcMain.on('free:wa:activity-ready', (event, payload) => {
      const record = this.record(event), current = record && this.registrations.get(record);
      if (!current?.challenge || !exact(payload, ['pageToken','challenge']) || payload.challenge !== current.challenge || typeof payload.pageToken !== 'string' || !/^[-\w]{8,100}$/.test(payload.pageToken)) return;
      if (current.pageToken) return; // Repeated ready cannot reset the dedup frontier.
      current.pageToken = payload.pageToken;
    });
    ipcMain.on('free:wa:activity', (event, payload) => {
      const record = this.record(event), registration = record && this.registrations.get(record);
      if (!registration?.pageToken || !exact(payload, ['pageToken','challenge','source','state','reason','messagesReady','connection','suppressedEvents','events']) || payload.pageToken !== registration.pageToken || payload.challenge !== registration.challenge || payload.source !== 'whatsapp-native') return;
      const c = payload.connection;
      if (!['ready','waiting','unavailable'].includes(payload.state) || !REASONS.has(payload.reason) || typeof payload.messagesReady !== 'boolean' || payload.messagesReady !== (payload.state === 'ready') || !Number.isSafeInteger(payload.suppressedEvents) || payload.suppressedEvents < 0 || payload.suppressedEvents > 1000000000) return;
      if (FAILURE_REASONS.has(payload.reason) && payload.state !== 'unavailable') return;
      if (!exact(c, ['state','source','nativeState']) || c.source !== 'platform-native' || !NATIVE_STATES.has(c.nativeState)) return;
      const expected = c.nativeState === 'CONNECTED' ? 'connected' : ['UNPAIRED','UNPAIRED_IDLE'].includes(c.nativeState) ? 'login-required' : !c.nativeState || ['OPENING','PAIRING','UNLAUNCHED'].includes(c.nativeState) ? 'unknown' : 'offline';
      if (c.state !== expected || payload.messagesReady && c.state !== 'connected' || !Array.isArray(payload.events) || payload.events.length > 128) return;
      const cumulative=payload.events.length>0&&payload.events.every(entry=>exact(entry,['sequence','messageType','count']));
      if(!payload.messagesReady&&payload.events.length&&!cumulative||registration.counterMode&&payload.events.length&&!cumulative)return;
      let last = 0;
      let total=0;const counters=new Map();
      for (const entry of payload.events) {
        if (!exact(entry, cumulative?['sequence','messageType','count']:['sequence','messageType']) || !Number.isSafeInteger(entry.sequence) || entry.sequence <= last || entry.sequence < 1 || !MESSAGE_TYPES.has(entry.messageType)) return;
        if(cumulative){
          const previous=registration.counters.get(entry.messageType)||{count:0,sequence:0};
          if(counters.has(entry.messageType)||!Number.isSafeInteger(entry.count)||entry.count<1||entry.count<previous.count||entry.count>entry.sequence||entry.count===previous.count&&entry.sequence!==previous.sequence||entry.count>previous.count&&entry.sequence<=previous.sequence)return;
          total+=entry.count;if(!Number.isSafeInteger(total))return;counters.set(entry.messageType,{count:entry.count,sequence:entry.sequence});
        }
        last = entry.sequence;
      }
      if(cumulative&&(total!==last||total<registration.sequence||!registration.counterMode&&registration.sequence>0||[...registration.counters.keys()].some(type=>!counters.has(type))))return;
      const changes=cumulative?payload.events.map(entry=>({...entry,delta:entry.count-(registration.counters.get(entry.messageType)?.count||0)})).filter(entry=>entry.delta):[];
      if(cumulative){registration.counterMode=true;registration.counters=counters;registration.sequence=total;}
      const snapshot = { state: payload.state, reason: payload.reason, messagesReady: payload.messagesReady, connection: { ...c }, suppressedEvents: payload.suppressedEvents };
      const signature = JSON.stringify(snapshot);
      if (registration.signature !== signature) { registration.signature = signature; record.waActivity = snapshot; this.onState(record, snapshot); }
      if(cumulative){
        if(this.registrations.get(record)!==registration||registration.pageToken!==payload.pageToken||this.record(event)!==record)return;
        const count=changes.reduce((sum,entry)=>sum+entry.delta,0);
        // Types remain validated above, but one account snapshot triggers only
        // one state render/sound/toast, even for a mixed burst of media/text.
        if(count)this.onMessage(record,{source:'whatsapp-native',sequence:total,...(changes.length===1?{messageType:changes[0].messageType}:{messageTypes:changes.map(entry=>entry.messageType)}),count});
        return;
      }
      for (const entry of payload.events) {
        if (entry.sequence <= registration.sequence) continue;
        registration.sequence = entry.sequence;
        this.onMessage(record, { source: 'whatsapp-native', sequence: entry.sequence, messageType: entry.messageType });
      }
    });
  }
  register(record) {
    if (this.registrations.has(record)) return;
    this.reset(record);
    record.view.webContents.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
      if (details?.isMainFrame === true && !details.isSameDocument || isMainFrame === true && !isInPlace) this.reset(record);
    });
    record.view.webContents.on('dom-ready', () => {
      if (this.closed || this.isReadOnly() || this.views.get(record.id) !== record || record.view.webContents.isDestroyed()) return;
      const registration = this.registrations.get(record);
      if (!registration) return;
      // The main process issues a new nonce only after the new main document is
      // ready; queued ready/events from the departed document cannot rebind it.
      registration.challenge = randomUUID(); registration.pageToken = ''; registration.sequence = 0; registration.signature = '';registration.counterMode=false;registration.counters=new Map();
      try { record.view.webContents.send('free:wa:activity-challenge', { challenge: registration.challenge }); } catch { registration.challenge = ''; }
    });
    record.view.webContents.once('destroyed', () => { this.registrations.delete(record); record.waActivity = null; });
  }
  reset(record) { this.registrations.set(record, { pageToken: '', challenge: '', sequence: 0, signature: '',counterMode:false,counters:new Map() }); record.waActivity = null; }
  record(event) {
    if (this.closed || this.isReadOnly()) return null;
    for (const record of this.views.values()) {
      const contents = record.view.webContents;
      if (!this.registrations.has(record) || contents.isDestroyed() || contents !== event.sender || event.senderFrame !== contents.mainFrame) continue;
      try { const account = this.getAccount(record.id); if (!account || account.isOff || !['whatsapp','whatsapp-pure'].includes(account.platform) || new URL(event.senderFrame.url).origin !== 'https://web.whatsapp.com') return null; } catch { return null; }
      return record;
    }
    return null;
  }
  close() { this.closed = true; for (const record of this.views.values()) this.reset(record); }
}
module.exports = { ActivityBridge };
