'use strict';
const { randomUUID } = require('node:crypto');

const NATIVE_STATES = new Set(['','CONNECTED','CONFLICT','DEPRECATED_VERSION','OPENING','PAIRING','PROXYBLOCK','SMB_TOS_BLOCK','TIMEOUT','TOS_BLOCK','UNLAUNCHED','UNPAIRED','UNPAIRED_IDLE']);
const REASONS = new Set(['','inspection-or-disabled','origin-unconfirmed','token-unconfirmed','page-closed','module-unavailable','event-contract-unavailable','main-world-unavailable','sync-pending']);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));

// A capability per registered WA page, independent of the currently opened chat.
// No endpoint permits reading text, contacts, drafts, or choosing an IPC target.
class ActivityBridge {
  constructor({ ipcMain, views, getAccount, isReadOnly = () => false, onUnreadRefresh = () => {}, onState = () => {} }) {
    Object.assign(this, { views, getAccount, isReadOnly, onUnreadRefresh, onState });
    this.registrations = new WeakMap(); this.closed = false;
    ipcMain.on('free:wa:activity-ready', (event, payload) => {
      const record = this.record(event), current = record && this.registrations.get(record);
      if (!current?.challenge || !exact(payload, ['pageToken','challenge']) || payload.challenge !== current.challenge || typeof payload.pageToken !== 'string' || !/^[-\w]{8,100}$/.test(payload.pageToken)) return;
      if (current.pageToken) return; // Repeated ready cannot reset the refresh revision.
      current.pageToken = payload.pageToken;
    });
    ipcMain.on('free:wa:activity', (event, payload) => {
      const record = this.record(event), registration = record && this.registrations.get(record);
      if (!registration?.pageToken || !exact(payload, ['pageToken','challenge','source','state','reason','connection','unreadRevision']) || payload.pageToken !== registration.pageToken || payload.challenge !== registration.challenge || payload.source !== 'whatsapp-native') return;
      const c=payload.connection,revision=payload.unreadRevision;
      if(!['ready','waiting','unavailable'].includes(payload.state)||!REASONS.has(payload.reason)||!Number.isSafeInteger(revision)||revision<0)return;
      if(!exact(c,['state','source','nativeState'])||c.source!=='platform-native'||!NATIVE_STATES.has(c.nativeState))return;
      const expected=c.nativeState==='CONNECTED'?'connected':['UNPAIRED','UNPAIRED_IDLE'].includes(c.nativeState)?'login-required':!c.nativeState||['OPENING','PAIRING','UNLAUNCHED'].includes(c.nativeState)?'unknown':'offline';
      if(c.state!==expected||payload.state==='ready'&&(c.state!=='connected'||payload.reason!=='')||payload.state==='waiting'&&payload.reason!=='sync-pending'||payload.state==='unavailable'&&['','sync-pending'].includes(payload.reason))return;
      // A failed main-world read has no revision. Preserve the accepted frontier
      // while still exposing the unavailable state, never fabricate a count.
      if(revision<registration.revision&&!(revision===0&&payload.reason==='main-world-unavailable'))return;
      const snapshot={state:payload.state,reason:payload.reason,connection:{...c}},signature=JSON.stringify(snapshot);
      if(registration.signature!==signature){registration.signature=signature;record.waActivity=snapshot;this.onState(record,snapshot);}
      if(revision>registration.revision){
        registration.revision=revision;
        if(this.registrations.get(record)===registration&&this.record(event)===record)this.onUnreadRefresh(record);
      }
    });
  }
  register(record) {
    if (this.registrations.has(record)) return;
    this.reset(record);
    const contents=record.view.webContents;let recovery=null;
    const challenge=()=>{
      if (this.closed || this.isReadOnly() || this.views.get(record.id) !== record || contents.isDestroyed()) return;
      const registration = this.registrations.get(record);
      if (!registration) return;
      registration.challenge = randomUUID(); registration.pageToken = ''; registration.revision = 0; registration.signature = '';
      try { contents.send('free:wa:activity-challenge', { challenge: registration.challenge }); } catch { registration.challenge = ''; }
    };
    contents.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
      if (!(details?.isMainFrame??isMainFrame)||(details?.isSameDocument??isInPlace))return;
      recovery??=this.registrations.get(record)?.challenge?{frame:contents.mainFrame,url:contents.mainFrame.url}:null;
      this.reset(record);
    });
    // A committed document must initialize through dom-ready. Only an aborted
    // pre-commit navigation may renew the still-current document's capability.
    contents.on('did-navigate',()=>{recovery=null;});
    contents.on('dom-ready',()=>{recovery=null;challenge();});
    contents.on('did-stop-loading',()=>{
      if(!recovery||contents.isDestroyed()||contents.isLoadingMainFrame())return;
      const prior=recovery;recovery=null;
      if(contents.mainFrame!==prior.frame||contents.mainFrame.url!==prior.url||this.registrations.get(record)?.challenge||this.record({sender:contents,senderFrame:contents.mainFrame})!==record)return;
      challenge();
    });
    contents.once('destroyed', () => { recovery=null;this.registrations.delete(record); record.waActivity = null; });
  }
  reset(record) { this.registrations.set(record, { pageToken: '', challenge: '', revision: 0, signature: '' }); record.waActivity = null; }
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
