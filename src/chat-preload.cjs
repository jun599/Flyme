'use strict';
// The guest is sandboxed and isolated. Nothing is exposed to the page's main world.
const { ipcRenderer, contextBridge } = require('electron');
// Sandboxed preload cannot require the host formatter. Contract tests keep
// this budget and X/Y whole-message accounting identical to smart-reply.cjs.
const MAX_REPLY_CONTEXT_CHARS=30000;
const PAGE_TRANSLATION_ACTIONS=new Set(['clear-translations','show-translations','hide-translations']);
function replyContextError(code){const error=new Error(code==='SMART_REPLY_CONTEXT_LIMIT'?'聊天上下文超过30000字符，消息未截断或发送给AI':'智能回复上下文无效，未发送给AI');error.code=code;return error;}
function replyContextErrorFields(error){
  const code=error?.code;
  return ['SMART_REPLY_CONTEXT_LIMIT','SMART_REPLY_CONTEXT_INVALID'].includes(code)?{error:replyContextError(code).message,errorCode:code}:{error:error.message};
}
function appendReplyContext(selected,sender,value){
  if(!['self','other'].includes(sender)||typeof value!=='string'||!value.trim())throw replyContextError('SMART_REPLY_CONTEXT_INVALID');
  const text=value.trim(),characters=selected.reduce((sum,message)=>sum+2+message.text.length,0)+selected.length+2+text.length;
  if(characters>MAX_REPLY_CONTEXT_CHARS){if(!selected.length)throw replyContextError('SMART_REPLY_CONTEXT_LIMIT');return false;}
  selected.push({sender,text});return true;
}

const adapters = {
  whatsapp: {
    incoming: '#main .message-in .selectable-text, #main [data-testid~="selectable-text"]', readRoot: '#main',
    composer: '#main footer [contenteditable="true"]',
    send: '#main footer button[aria-label="发送"], #main footer button[aria-label="Send"], #main footer [data-icon="send"], #main footer [data-icon="wds-ic-send-filled"]',
    context: '#main .message-in .selectable-text, #main .message-out .selectable-text, #main [data-testid~="selectable-text"]', contextRoot: '.message-in, .message-out, [data-id]', contextSelf: '.message-out',
    identity: '#main > header', active: '#pane-side [aria-selected="true"], [role="grid"] [aria-selected="true"]'
  },
  'telegram-k': {
    incoming: '.bubbles .bubble:not(.is-out) .message, .bubbles .bubble:not(.is-out) .message-text', readRoot: '.bubbles',
    composer: '.chat-input .input-message-input[contenteditable="true"], .chat-input [contenteditable="true"][role="textbox"]',
    send: '.chat-input .btn-send.send, .chat-input .btn-send:not(.is-record):not(.record)',
    context: '.bubbles .bubble .message, .bubbles .bubble .message-text', contextRoot: '.bubble', contextSelf: '.is-out',
    identity: '.chat-info .peer-title, .chat-info .person, .chat-topbar .peer-title', active: '.chatlist-chat.active[data-peer-id]'
  },
  'telegram-z': {
    incoming: '.MessageList [data-message-id] .text-content', readRoot: '.messages-layout .MessageList, .MessageList',
    contextRoot: '[data-message-id]',
    composer: '#editable-message-text[contenteditable="true"]',
    send: '.middle-column-footer .send.Button, .middle-column-footer .icon-send',
    identity: '.MiddleHeader .ChatInfo, .MiddleHeader .info, .MiddleHeader .title', active: '.ListItem.active [data-chat-id], .ListItem.active[data-chat-id]'
  },
  'google-chat': {
    incoming: '[role="main"] c-wiz[data-creator-id] [id][jsname][jsaction][jscontroller], [role="main"] [data-id][data-user-id] [id][jsname][jsaction][jscontroller]',
    readRoot: '[role="main"]', composer: '[aria-multiline="true"][contenteditable]',
    send: '[data-is-room-compose-postbar] [data-has-help-me-refine-settings] button[jsname="GBTyxb"]',
    contextRoot: 'c-wiz[data-creator-id], [data-id][data-user-id]', arrivalReliable: false, stableMessageIds: false, uniqueComposer: true
  },
  'google-voice': {
    incoming: 'gv-text-message-item .subject-content-container .content', readRoot: 'gv-text-message-item',
    composer: '.message-input-container textarea', send: '[svgicon="send"]', contextRoot: 'gv-text-message-item',
    arrivalReliable: false, stableMessageIds: false, uniqueComposer: true
  },
  'google-messages': {
    incoming: 'mw-conversation-container .text-msg.msg-content', readRoot: 'mw-conversation-container',
    composer: '.input-area textarea', send: '.send-button', contextRoot: 'mws-text-message-part',
    arrivalReliable: false, stableMessageIds: false, uniqueComposer: true
  },
  'line-business': {
    incoming: '.chat-reverse:not(.chat-secondary) .chat-body .chat-item .user-select-text, .chat-secondary:not(.chat-reverse) .chat-body .chat-item .user-select-text',
    readRoot: '#content-secondary', contextRoot: '.chat-body', send: '#editable-unit input[type="submit"]',
    arrivalReliable: false, stableMessageIds: false
  },
  zoom: {
    incoming: '[data-testid="active_panel"] [data-message-id] ._textContent_1iev9_34',
    readRoot: '[data-testid="active_panel"]', contextRoot: '[data-message-id]', contextSelf: '._highlight_1iev9_55',
    arrivalReliable: false
  },
  demo: { incoming: '#messages .message:not(.mine)', context: '#messages .message', contextRoot: '.message', contextSelf: '.mine', readRoot: '#messages', composer: '#message', send: '#composer button', identity: 'body > header' }
};
adapters['whatsapp-pure'] = adapters.whatsapp;

let config = {}, adapter = null, adapterName = '', configError = '', runtimeReason = '', generation = 0, sequence = 0;
// The document origin is available before the host's first configuration IPC.
const whatsAppDocument = globalThis.location?.origin === 'https://web.whatsapp.com';
let awaitingWhatsAppPolicy = whatsAppDocument;
const whatsAppSendPage = () => awaitingWhatsAppPolicy || ['whatsapp','whatsapp-pure'].includes(adapterName);
const waAlternateComposer = '[data-testid="conversation-compose-box-input"]';
// Only these authored bubble buttons use Free 2.4.48 core.bin g_t literal data.
// The five values match the last property for each key in the original dictionary.
const GUEST_BUTTON_LABELS = {
  '手动翻译': {'en-US':'Manually translate',vi:'Dịch thủ công'},
  '点击翻译': {'en-US':'Click to translate',vi:'Nhấn để dịch'},
  '翻译失败，点击重试': {'en-US':'Translation failed, click to retry',vi:'Dịch thất bại, nhấn để thử lại'},
  '刷新': {'en-US':'Refresh',vi:'Làm mới'},
  '智能回复': {'en-US':'Smart reply',vi:'Trả lời thông minh'}
};
let guestButtonLocale = null;
const guestButtonText = key => Object.hasOwn(GUEST_BUTTON_LABELS,key) ? GUEST_BUTTON_LABELS[key][guestButtonLocale] || key : key;
let pending = null, activeCommit = null, activeNativeEdit = null, approved = null, editing = 0, suppressedEnter = null, scanTimer, statusTimer, lastStatus = '', lastStatusAt = 0;
let incomingSignature = '', outgoingSignature = '', incomingGeneration = 0, activeTranslations = 0, stopped = false;
let googleCoolingOrRecovering = false;
let fullMessageScan = true, scannedMessageElements = [];
const dirtyMessageScopes = new Set();
let baselineNeeded = true, lastMessage = null, lastConversation = '', translationsVisible = true;
let context = { conversationId: '', conversationKey: '', conversationType: 'unknown', reason: '尚未识别稳定会话标识，自动翻译已暂停' };
let auxiliary = null, auxiliaryInput = null, auxiliaryHint = null, translationMenu = null;
let auxiliaryLayoutStyle = null, auxiliaryResizeObserver = null, auxiliaryLayoutFooter = null;
let messageReplyRequest = null;
let composerStatus = null, composerStatusObserver = null, composerStatusTarget = null;
let presentationActive = true;
let whatsappSnapshot = { state: 'absent' }, whatsappMessageDirections = new Map();
let whatsappStarredDirections = new Map();
let whatsappIncomingBaseline = null;
let telegramIncomingFrontier = null, telegramBaselineSecond = null, telegramMessageMetadata = new Map();
let unreadSignature = '', nextUnreadReadAt = 0, lastUnreadReadAt = 0, unreadReadTimer = null, unreadReadDue = 0;
let telegramArrivalSignature = '', telegramArrivalTimer = null, telegramArrivalLast = {revision:0};
let lineZoomSnapshot = { state: 'unavailable' }, lineZoomMessages = new WeakMap(), zoomEditorSelection = null, composerRevision = 0;
const observedMessages = new WeakSet(), observedMessageIds = new Set();
const messages = new Map(), completedCommands = new Map(), completedCommits = new Map();
let pageToken = crypto.randomUUID(), resumePageToken='', resumeChallenge='';
const diagnosticEvents = [];
// Free 2.4.48 core.bin injectImgs[2], data URI SHA-256 167ef5e2e26e30661a4d49bc4e4262d37758b6a73bb74b2d2128da30a5fec5dc.
const TRANSLATION_REFRESH_ICON="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAADICAYAAACtWK6eAAAAAXNSR0IArs4c6QAADxxJREFUeF7tnQ223LYNhaWVpFlJmpWkWUmdldReSeOVtF2JevBCOfJkZkQCuCBI3jnHx37PIkWC+IQfQpx944cSoAReSmCnbCgBSuC1BAgItYMSeCMBAkL1oAQICHWAEtBJgBZEJze2WkQCBGSRheY0dRIgIDq5sdUiEiAgiyw0p6mTAAHRyY2tFpEAAVlkoTlNnQQIiE5ubLWIBAjIIgvNaeokQEB0cmOrRSRAQBZZaE5TJwECopMbWy0iAQKyyEJzmjoJEBCd3NhqEQkQkEUWmtPUSYCA6OSmbnUcx99KY/n7/Pe1v/9efvj2733fr79X358N2yRAQNrkdXv1cRz/2Lbth6L8f780eAbDbX8PFwgk8uf38vuv8jPhaRVj/fUEpF5W311ZLIEA8FP5D/m3BwTKEX1AI38IjVaCT9oRkEphHschAPyybVtvECpHTGBqBfXuOgLyRjoDQvFurcW6fBErQ5esHh0C8iCrEkOI2zSKpahf7T+vFFh+Y/xyLzoCsm3bZJbiftW/v4KwvJHY0oAUMP5ZrEWrYs12PV0wBul/SIBgvGVb0sjifjFW2bZtKQtS4oszEzWbBUDM59fVQVkCEIJhZueTZMBWzH5NDUjZzPsXYwwzINLBh+u17/tnl94G6WR2QP7TeXd7EDVoGqYE87+uYk0ISJNu8OKLBJZwu2YHRFK4spD8YCQgbpdYk7N4EnOXjr1ODUhJ6dLNwivYtNZkBUAkSJcS9Iyfs3z9HNu1GrhnZbBGVlPGJisAIjVV/9asuLHNme2R8vMzC/Tx0lNLgFsycQLLs7L6jBCJyzVNpmt6QALdLFEKgSFsB7pUBFwLK7MAM43LtQog4mKJq+X5CQfibvDJgJnC5VoCEEcr8gHFKC5EggoCcSl/bnEp7x4C0f+/EiDalO/wVa4XyyKWNNoNGxqSlQBpDdbFWkhpxVSniXSsZBZLMtx+SXpAjuM439cwlzccxyHZrOtJI88s9pRgPE60EyjDZbhSA/Kg0HK8zY8WH7T45K+C9SXAeAGKvAIQtVf0ad93ed9kiE9aQF487X+0ujzHcTzurC8JxgtQ5OEREaMMY0lSAvLGFTI/fcrGm7ht8pkuxrA+louVFfmgQTE/7KxzrWmfDpCbOEE24X6umRivsUngOI7zPRokKOkhSQNIw8tN6YVqU808rUsgj3a7Uq9nCkAa4BDtGcZ/zaPqtpEUa4IK4lPvk3QHpMAh6ddaU043y6bvqtYl3Y7aaEwLSVdAChySVWr9pDbLrZMZ5Xqwy2VOwCDk2A2QImxtGTrdLIQ2VPb5JFVe2fL2snSQdAHECIdI+fO+73JmEz+dJACMS1J5B+GAOMBxqkQqQXbS0663LXGJ9zv/qeKRUEAc4RDFICBd8fjj5iBI0rhaYYDc1EFpljqNEDWDn6kNCJIUcWYIICABMt2biDLAGqdwteCAAIM5ulmJAAG5W929BCggYDhkTVKY4WR62nU4AEvSNdaEAVL5cpJ1MelmWSUIaO+89l0Pf4AA4iyguyXs+oS5G9yq/++8mdjN1XIHJBgOullJCVTU2N3NpMuD0BWQDnCIULmrfqdanf7fOR7pYkVcAGksV0csV5enC2Iis/XpDEn4OpsBSQCH6NSQR8rMBsOr+TjGI+FWxASIoVzdWzfoZnlL1LG/kUuM1IA4T9q6HEz3WiUIbu+4JxZqRVSAJIPjXNpw/xSsU1N175zVClvrZkASuVWPChT6ZJlKe4Mm4xiwh621BhDtIdDoZaCbhZawQ/9OAbv5lM3aqWgAkcMVWg5ZqB2Lx3VhptdjsCv24eieh6x1MyDnoib7spZzWCxeHIA6JysSkrlUA/K4DgUYOQRZTk+vPcLHezlDhOY96NX6G8mKuAFyXeQiAPnVecZrJDAhpnc1pfaer5MVgXsMEEAeYBE4NGdfadcELjTtwNjuTwk4WRF4YiYCkOisF92sQUh0siJQjyECkJpvdXJd0n3f4fNyHfCinTkd5AH1GKCK5LCpKC/ua+IX6FNlUX2GTNvBikA9BjQgFvfqYzNImU4O22mFaM1CnXrUaCE9BjQgFvfqqZJXAgMP3hbSYehUnYJ1mMcAA8TBvaqa9Iv9F6hfCtWYBTt3cLNg640EpPV7ya+qoaq1KbBI26m+23x2ZhyKGGEeAxIQS/zBGGJ2Ki7zy+xmIQGxxB98hXYhQGSqDm4WRGeQgBzaNUZmJbRjYjusBBxOxIHEIRBAjAG6Kv7ALh97R0vAIQ6B7IegAGH8gdaoyfp3iEMggToKEPlube3XBjNAn0z5a6djjEMgngcKEAbotVrB675JwCEOqdo7axE5ChAG6C2rwGs/JOBQdpIfEGOAvjGDtS4tDtW97pksdwtiDLYgfuS6KjfWzI26I5MdAhBLBguSiRhLTdYdrdX72LbNPcGDsCAWQCC57HVVbryZGzNZ7vqDAMSS4nWf4HgqsvaICcj79Xc3kWur23izN6Z63V10hAWx7IEQkPF02nXEBIQWxFWhZuvMuBdCCzKbQnA+30vACIj7NgHCxZJD4jQnkYik6GItTgwBoYu1OALvp28se5/egjDNuzg+KwBiyWIREAJi2WiePkh3n+Di+jbc9I0WxF1/EEG6xYK4T3A4DVl8wMYg3d0DQQBiKTUhIATEoj/TA8L3QQiIBRD3bQKEBbEEWaIe7m+FLa5zQ03fWGqyBCCQA8CG0pKFB3sch/p17W3b3HUHYUHkNBMxk9qP+1th2oGwXbwELIAgXtdGAGI5tFpWxD3Qil9m3lEjAesbhUMAIoKxPAW2bWMmS6NdE7QxvpPuXmYiInW3IAUQS8EiM1kTKLtmCsZNQojngQLEslnITJZGuyZoYwTEPYOFtCCWXLaMi4H6BArfOgWja+6ewUICYs1kMQ5p1a7Br88YoCMBsWay6GYNrvCtw88YoMMA8QjUuaPeqmJjX58x/kADYg3UIUHX2GqUe/TFTZIsZPOXqBrPw4LEH2hArDVZkLx2bhUbd3QPFuB32c/atu3rtm233zqcNf5AA+IRh8CeDOOqYs6R3xQZvgXG6F5BH6SQfZBzCY1mU7qBbP7kVLGxR9Wo5CcwX8QdM+oJ1BVHA2LdD2E2axBuDFkoiVe0x0TBqy7QgFj3Q7hpOAggTpnL1tlC3StoDFIEJk8GqcuyfLhpaJFeYFvj++SakULdKzggjk8VvmWoUZ/gNg5fodY0YkR5++MAoC5WAcTDzaIVaVKdfhcbA+7WgUuwL5/fatLJrZ2HWBBaEc2yjNvG+E65deJN+y81N4NbkAKIRzaLVqRmRTtfE+1m3Uz3GzD7vp/WpklCUYB4bBrKxBiLNC1v/MXWXXHgiAUQeY2iqQwmBBBHN4tWBKhBXl0HxyEtw25+zygSEGtt1ikIeGqvReK89q8SaNxVjxRhswcSBoijFRETKTVaTaYychVWv5dhVx0pOlVdXzQgtCJIFUjUdyI3Sx6k4lrlDdLPdSsBnLwnoq69uehAs7lMpD/TD6XDrvozmZrgkA5DLUhxs7ysCF2txJglcLPMcPQCRKyHlxVhwJ4bEtP5aIapuRUxhlsQZysi3RESgyYhm3Zys1y3AnoB4mlFZI0ZjyA1Xdl3h111Vzi6uFiXgN0rFpEuGY8olRjdzHgYXMvw3OHoCojjvsgpxE/btn28wtkiVV6LlUBQuhcCRwZAvGq0vkGy77uUPvOTRAIBu+rQcwu6xCDXtQMIkEF7EjiKl+D9ELzODgpHdwtyiUe804GEJBck3usrs2suPNSIpLsFKU8Zz4Cd7pZGE4BtAOneEDjSWJACifWo0mdLTEsCVPzarp131VVFh7VjfbwuhQUBulrSNSHRaodjO6dsVigcqSxIsSLeG4jf3C2mgB21XdGVg5sVDkc6QIDxiHSteuVSoQts8kQChl11l6JD7aKkcrEurhYiaJfuueOu1RSHdgo3qyscKS0IOB45uw/Lgjjo1TRdNB4J1B2O7ICg4pFT4T7LgWMsTYnjr2FT2K1c3Tq7lC7WxYqgIaHLZdWghvaV6V5YXVXDUL9dmhqQErRLqYIcPOfxmu4rGbHQUaM9ijY3cUgqOFK7WFfZF9MsZ/wiIRFrIoWOskisCL4sQEnRym/MLukbNysdHMMAUiyJZLbQkMitmA4ucDzZuzC7pC/crJRwDAXIBRJxhyI+ywbxN5t65gzgg5sFr8i1KEv6GORxckHu1vW2YlHEtVCdq2RZnOi2lbvd5qd9sSLiEcgLbvIgSvsZDpBiScTVEgEjY5LHRZsSlKKsvxT3tVZRlzkDYEhAArNbzxTmu29ordWobNeV0g/tQ2aZAtBhASmQoPdJ7vRaYPkySuarQCHWQlLn1s8SVmRoQJJAciqa+7cbWTX44o7+1OhC1dzaHKzX3KT3NcMDcgqwMsCMlHc4MMVCyBwFCLESyBjNHKxHLob2XtMA0jF4r5W97CHInzMb9rX8vLVsTJYDwEXxT+WPgOHVHKd3s6YCJJnLVQvO9bpzB//8+2oBkNZAM1ZpM32wPh0giV0urRJmbze1FZkWkGJNIgodsyswenxTB+tTA/JgTdBBK1oRs/Y/dbC+BCAXayIbYx57AFmVtce40rzchJj8MoBcrEmPMhXE2mXoM8VrsUhBLAcI3S4XdZqyLu2ZZJYF5JISPt2ujGlUF2127GQZME6ZLQ3IVXE6lNE76i28q+XAICAvdMpY5QrX1OAbyLsa8s7G9O/CvJIrLchrUCTbdZaDr+Z+LQ8GLUjDo9i5TLzhzqGXEoon4qYFadDB8vbdWTo+g1UhFDfrT0AaAHkI6s+K2vMFpBGAkVji43ijlgpipYimaEZAnJbxUoZ+fWOvJzTnYQhSVs+zvpTrTECUgqtpdoFG3DL5nPVgXuCcZfGnZfgfYahZmfprCEi9rFyvLPBIn8/e+fhh2zZR9vNzvmz18TPdI9eleNsZAYmTNe80oAQIyICLxiHHSYCAxMmadxpQAgRkwEXjkOMkQEDiZM07DSgBAjLgonHIcRIgIHGy5p0GlAABGXDROOQ4CRCQOFnzTgNKgIAMuGgccpwECEicrHmnASVAQAZcNA45TgIEJE7WvNOAEiAgAy4ahxwnAQISJ2veaUAJEJABF41DjpMAAYmTNe80oAQIyICLxiHHSYCAxMmadxpQAv8HR11uI9XCZvEAAAAASUVORK5CYII=";
// Free calculates ENTER_TIMESTAMP once, at local midnight of script initialization.
// It is not the time a conversation is opened.
const historyBoundary = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime();
function recordDiagnostic(kind, code) {
  if (!['ready', 'config', 'context', 'incoming-error', 'prepare', 'command', 'cancel'].includes(kind)) return;
  const event = { at: Math.max(0, Math.floor(Date.now())), kind };
  if (['unavailable', 'invalid-input', 'cancelled', 'state-changed', 'translation-failed', 'command-failed', 'other'].includes(code)) event.code = code;
  diagnosticEvents.push(event);
  if (diagnosticEvents.length > 100) diagnosticEvents.shift();
}
const all = selector => selector ? [...document.querySelectorAll(selector)] : [];
const inspectionOnly = () => config.settings?.readOnlyInspection === true;
const metadataAllowed = () => !inspectionOnly() || config.settings?.metadataInspection === true;
const visible = element => element?.isConnected && !element.closest('[hidden], [aria-hidden="true"]') && element.getClientRects().length > 0;
const find = selector => all(selector).find(visible) || null;
const composer = () => {
  if (!adapter) return null;
  if (adapterName === 'line-business') {
    const hosts = all('#editor').filter(visible);
    const inputs = hosts.length === 1 ? [...(hosts[0].shadowRoot?.querySelectorAll('textarea') || [])].filter(visible) : [];
    return inputs.length === 1 ? inputs[0] : null;
  }
  if (adapterName === 'zoom') return zoomEditor()?.element || null;
  let candidates = all(adapter.composer).filter(visible);
  if(!candidates.length&&['whatsapp','whatsapp-pure'].includes(adapterName))candidates=all('#main footer [contenteditable], '+waAlternateComposer).filter(element=>element.isContentEditable&&visible(element));
  if (candidates.length === 1) return candidates[0];
  if (adapter.uniqueComposer) return null;
  // A reply/search editor can coexist with the draft. Never read the first
  // match while the user is typing into a different native editor.
  return candidates.find(element => element === document.activeElement) || null;
};
function emptyNativePlaceholder(element) {
  const paragraph=element.firstElementChild;
  return ['whatsapp','whatsapp-pure'].includes(adapterName)&&element.getAttribute('data-lexical-editor')==='true'&&paragraph?.tagName==='P'&&element.childNodes.length===1&&paragraph.childNodes.length===1&&paragraph.firstElementChild?.tagName==='BR'&&paragraph.textContent==='';
}
const readDraft = element => {
  if(inspectionOnly())throw new Error('只读结构检查期间不读取草稿');
  // A verified Lexical placeholder is empty, rather than a literal newline to
  // reinsert during cancellation. Real spaces, breaks and other objects remain.
  return element ? ('value' in element ? element.value : emptyNativePlaceholder(element)?'':element.innerText).replace(/\r\n?/g, '\n') : '';
};
const MESSAGE_NON_BODY = '[data-free-translation], [data-free-draft-controls], [hidden], [aria-hidden="true"], script, style, noscript, button, svg, .time, time, .MessageMeta, .message-meta, [data-testid="msg-meta"], .reactions, .message-reactions, .reply, .reply-message, .quoted-mention, blockquote';
const messageText = element => {
  if(inspectionOnly())throw new Error('只读结构检查期间不读取聊天正文');
  const copy = element.cloneNode(true);
  copy.querySelectorAll(MESSAGE_NON_BODY).forEach(node => node.remove());
  copy.querySelectorAll('br').forEach(node => node.replaceWith('\n'));
  if (adapterName === 'google-chat') {
    copy.querySelectorAll('[data-is-tooltip-wrapper], .app_translate-container').forEach(node => node.remove());
    copy.querySelectorAll('img').forEach(node => node.replaceWith(node.getAttribute('alt') || ''));
  }
  // LINE Business's original callback keeps inline images out of API payloads
  // and restores them at caret placeholders after translation.
  if (adapterName === 'line-business') copy.querySelectorAll('img').forEach(node => node.replaceWith('^'));
  return copy.textContent.replace(/\r\n?/g, '\n').trim();
};
const LINE_IMAGE_ATTRIBUTES = new Set(['src','srcset','sizes','alt','title','width','height','class','style','draggable','loading']);
function messageImageSignature(element) {
  return adapterName === 'line-business' ? JSON.stringify([...element.querySelectorAll('img')].map(image => [...image.attributes].filter(attribute => LINE_IMAGE_ATTRIBUTES.has(attribute.name)).map(attribute => [attribute.name,attribute.value]))) : '';
}
function appendLineTranslation(target,text,element) {
  const images = [...element.querySelectorAll('img')], parts = text.split('^');
  target.textContent = '';
  parts.forEach((part,index) => {
    target.append(document.createTextNode(part));
    if (index === parts.length-1 || !images[index]) return;
    const image = images[index].cloneNode(false);
    for (const attribute of [...image.attributes]) if (!LINE_IMAGE_ATTRIBUTES.has(attribute.name)) image.removeAttribute(attribute.name);
    target.append(image);
  });
}
function messageId(element) {
  if (adapter?.stableMessageIds === false) return '';
  if (adapterName === 'zoom') {
    const row = element.closest('[data-message-id]'), id = row?.getAttribute('data-message-id');
    const texts = row ? [...row.querySelectorAll('._textContent_1iev9_34')].filter(visible) : [];
    const metadata = texts.length === 1 ? lineZoomMessages.get(texts[0]) : null;
    return metadata?.id && metadata.id === id && context.conversationKey ? `${context.conversationKey}:${id}` : '';
  }
  const container = element.closest('[data-id], [data-message-id], [data-mid]');
  const native=whatsappMessageDirections.get(container?.getAttribute('data-id'));
  if(native?.nativeMessageId)return `${adapterName}:${native.nativeRemoteId}:${native.fromMe?'self':'incoming'}:${native.nativeMessageId}`;
  const starred=whatsappStarredDirections.get(container?.getAttribute('data-id'));
  if(starred)return `${adapterName}:${starred.remoteId}:${container.getAttribute('data-id')}`;
  return container ? `${lastConversation}:${container.getAttribute('data-peer-id') || ''}:${container.getAttribute('data-id') || container.getAttribute('data-message-id') || container.getAttribute('data-mid')}` : '';
}
function googleAdapter() { return ['google-chat','google-voice','google-messages'].includes(adapterName); }
function googleIdentity() {
  const none = { id: '', type: 'unknown' };
  const valid = value => typeof value === 'string' && value.length > 0 && value.length <= 300 && !/[\u0000-\u0020\u007f]/u.test(value);
  let url; try { url = new URL(location.href); } catch { return none; }
  const host = { 'google-chat': 'mail.google.com', 'google-voice': 'voice.google.com', 'google-messages': 'messages.google.com' }[adapterName];
  if (url.protocol !== 'https:' || url.hostname !== host) return none;
  if (adapterName === 'google-chat') {
    const ids = new Set(all('header [data-hovercard-id], [data-menu-corner] [data-hovercard-id], c-wiz[data-group-id] [data-hovercard-id]').filter(visible).map(node => node.getAttribute('data-hovercard-id')));
    if (ids.size !== 1) return none;
    const id = [...ids][0]; if (!valid(id)) return none;
    const email = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
    return { id, type: email.test(id) ? 'private' : 'group' };
  }
  if (adapterName === 'google-voice') {
    const values = url.searchParams.getAll('itemId');
    return values.length === 1 && valid(values[0]) ? { id: values[0], type: values[0].includes('g.Group') ? 'group' : 'private' } : none;
  }
  const match = url.pathname.match(/\/conversations\/([^/]+)\/?$/);
  if (!match || !valid(match[1])) return none;
  const selected = all('[routerlinkactive="selected"][aria-selected="true"]').filter(visible);
  if (selected.length !== 1) return none;
  const link = selected[0].matches('a[href]') ? selected[0] : selected[0].querySelector('a[href]');
  let linkURL; try { linkURL = new URL(link?.getAttribute('href') || '', url.href); } catch { return none; }
  if (!link || linkURL.origin !== url.origin || linkURL.pathname !== url.pathname) return none;
  return { id: match[1], type: selected[0].querySelector('mws-group-avatar') ? 'group' : 'private' };
}
function googleDirection(element) {
  if (adapterName === 'google-chat') {
    const row = element.closest('c-wiz[data-creator-id], [data-id][data-user-id]');
    return !row ? '' : row.querySelector('[data-member-id][data-is-message]>img') ? 'other' : 'self';
  }
  if (adapterName === 'google-voice') {
    const row = element.closest('gv-text-message-item'), incoming = !!row?.querySelector('.incoming'), outgoing = !!row?.querySelector('.outgoing');
    return incoming === outgoing ? '' : incoming ? 'other' : 'self';
  }
  const row = element.closest('.text-msg-container');
  return !row ? '' : row.matches('.outgoing') ? 'self' : 'other';
}
function googleHistory(element) {
  const unknown = { timestamp: null, isOld: null, historyUnknown: true };
  const result = milliseconds => Number.isFinite(milliseconds) && milliseconds >= 0 ? { timestamp: milliseconds / 1000, isOld: milliseconds < historyBoundary, historyUnknown: false } : unknown;
  const calendar = (year, month, day, hour = 0, minute = 0, second = 0) => {
    const date = new Date(year, month - 1, day, hour, minute, second);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day && date.getHours() === hour && date.getMinutes() === minute && date.getSeconds() === second ? date.getTime() : NaN;
  };
  if (adapterName === 'google-chat') {
    const raw = element.closest('[jscontroller][jsdata]')?.querySelector('[data-absolute-timestamp]')?.getAttribute('data-absolute-timestamp');
    return typeof raw === 'string' && /^\d{1,16}$/.test(raw) && Number.isSafeInteger(Number(raw)) ? result(Number(raw)) : unknown;
  }
  if (adapterName === 'google-voice') {
    const label = element.closest('gv-text-message-item')?.querySelector('.container>.cdk-visually-hidden')?.textContent || '';
    const match = label.match(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s+(\d{4}),\s+(\d{1,2}):(\d{2})\s+(AM|PM)\.$/);
    if (!match || +match[5] < 1 || +match[5] > 12 || +match[6] > 59) return unknown;
    const month = ['January','February','March','April','May','June','July','August','September','October','November','December'].indexOf(match[2]) + 1;
    const milliseconds = calendar(+match[4], month, +match[3], +match[5] % 12 + (match[7] === 'PM' ? 12 : 0), +match[6]);
    return result(milliseconds);
  }
  // Retain the original fixed aria-label token extraction, but reject unknown
  // locale/date forms instead of treating parse failure as a new message.
  let label = element.closest('mws-text-message-part')?.getAttribute('aria-label') || '';
  let at = label.lastIndexOf(' '); if (at < 0) return unknown;
  label = label.slice(0, at); at = label.lastIndexOf(' '); if (at < 0) return unknown;
  const match = label.slice(at + 1).match(/^(\d{4})年(\d{1,2})月(\d{1,2})日(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  return match ? result(calendar(+match[1], +match[2], +match[3], +(match[4] || 0), +(match[5] || 0), +(match[6] || 0))) : unknown;
}
function googleCapabilityReason() {
  if (!googleAdapter()) return '';
  if ([...messages.values()].some(record => record.historyUnknown)) return '部分消息时间未识别，已暂停对应翻译；新来信提示和智能回复仍待确认消息标识';
  return '当前文本适配不包含可靠新来信提示和智能回复，尚未确认稳定消息标识';
}
function lineZoomAdapter() { return adapterName === 'line-business' || adapterName === 'zoom'; }
const ZOOM_EDITORS = Object.freeze({ send: ['chat_box', 'send_btn'], reply: ['reply_chat_box', 'reply_send_btn'], edit: ['edit_chat_box', 'edit_send_btn'] });
function selectZoomEditor(value) {
  const before = zoomEditorSelection;
  if (before?.element !== value?.element || before?.panel !== value?.panel || before?.mode !== value?.mode || before?.candidates.length !== value?.candidates.length || before?.candidates.some((element,index) => element !== value?.candidates[index])) composerRevision++;
  zoomEditorSelection = value;
  return value;
}
function zoomEditor() {
  const panels = all('[data-testid="active_panel"]').filter(visible);
  if (panels.length !== 1) return selectZoomEditor(null);
  const panel = panels[0], candidates = [];
  for (const [mode, [input]] of Object.entries(ZOOM_EDITORS)) {
    const elements = [...panel.querySelectorAll(`[data-testid="${input}"] [contenteditable]`)].filter(visible);
    if (elements.length > 1) return selectZoomEditor(null);
    if (elements.length) candidates.push({ element: elements[0], panel, mode });
  }
  const focused = candidates.filter(value => value.element === document.activeElement || value.element.contains(document.activeElement));
  let selected = focused.length === 1 ? focused[0] : candidates.length === 1 ? candidates[0] : null;
  // Auxiliary focus may keep an explicitly selected native editor, but a new
  // visible editor or a changed panel invalidates that selection and T11 stage.
  if (!selected && auxiliaryInput && document.activeElement === auxiliaryInput && zoomEditorSelection?.panel === panel && candidates.length === zoomEditorSelection.candidates.length && candidates.every((value,index) => value.element === zoomEditorSelection.candidates[index])) selected = candidates.find(value => value.element === zoomEditorSelection.element);
  return selectZoomEditor(selected ? { ...selected, candidates: candidates.map(value => value.element) } : null);
}
// Fixed, read-only legacy metadata bridge. No body, draft, credential, site
// setter or arbitrary selector/function is supplied by the page or caller.
function readLineZoomMetadataInMainWorld(platform) {
  const unknown = { state: 'unavailable' };
  const read = (object,key) => {
    for (let at=object, depth=0; at && depth<4; at=Object.getPrototypeOf(at),depth++) {
      const descriptor = Object.getOwnPropertyDescriptor(at,key);
      if (descriptor) return Object.hasOwn(descriptor,'value') ? descriptor.value : typeof descriptor.get === 'function' ? Reflect.apply(descriptor.get,object,[]) : undefined;
    }
  };
  const visible = node => !!node?.isConnected && !node.closest('[hidden], [aria-hidden="true"]') && node.getClientRects().length > 0;
  const list = (root,selector) => [...root.querySelectorAll(selector)].filter(visible);
  const valid = value => typeof value === 'string' && value.length > 0 && value.length <= 300 && !/[\u0000-\u0020\u007f]/u.test(value);
  const stamp = value => typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.length <= 100 ? value : null;
  try {
    const url = new URL(location.href);
    if (url.protocol !== 'https:') return unknown;
    if (platform === 'line-business') {
      if (url.hostname !== 'manager.line.biz') return unknown;
      const match = url.pathname.match(/\/chat\/([^/]+)\/?$/), headers = list(document,'#content-secondary .sub-header'), units = list(document,'#editable-unit');
      if (!match || !valid(match[1]) || headers.length !== 1 || units.length !== 1) return unknown;
      const isUserChat = read(read(headers[0],'__vue__'),'isUserChat');
      if (typeof isUserChat !== 'boolean' || typeof read(read(units[0],'__vue__'),'setValue') !== 'function') return unknown;
      const bodies = list(document,'.chat-reverse:not(.chat-secondary) .chat-body .chat-item .user-select-text, .chat-secondary:not(.chat-reverse) .chat-body .chat-item .user-select-text').slice(-300);
      const messages = bodies.map(body => {
        const row = body.closest('.chat-body'), self = row?.matches('.chat-reverse:not(.chat-secondary) .chat-body'), other = row?.matches('.chat-secondary:not(.chat-reverse) .chat-body');
        return { self: self !== other ? self : null, timestamp: stamp(read(read(read(row,'__vue__'),'messageModel'),'timestamp')) };
      });
      return { state: 'matched', id: match[1], type: isUserChat ? 'private' : 'group', messages };
    }
    if (platform !== 'zoom' || url.hostname !== 'app.zoom.us') return unknown;
    const panels = list(document,'[data-testid="active_panel"]'), selected = list(document,'[data-observer-list-item-id][class*="activated"]');
    const id = selected.length === 1 ? selected[0].getAttribute('data-observer-list-item-id') : '';
    if (panels.length !== 1 || !valid(id)) return unknown;
    const bodies = list(document,'[data-testid="active_panel"] [data-message-id] ._textContent_1iev9_34').slice(-300), ids = new Set(), duplicated = new Set();
    const messages = bodies.map(body => {
      const row = body.closest('[data-message-id]'), messageId = row?.getAttribute('data-message-id');
      if (!row || !valid(messageId)) return { self: null, timestamp: null, id: '' };
      if (ids.has(messageId)) duplicated.add(messageId);
      ids.add(messageId);
      const keys = Object.getOwnPropertyNames(row).filter(key => key.startsWith('__reactProps$'));
      const found = [], seen = new Set(); let visits = 0;
      const visit = (props,depth=0) => {
        if (!props || typeof props !== 'object' || seen.has(props) || depth>8 || ++visits>128) return;
        seen.add(props);
        const children = read(props,'children');
        if (!Array.isArray(children)) return;
        for (const child of children) {
          const nested = read(child,'props'), message = read(nested,'message');
          if (message && typeof message === 'object') found.push(message); else visit(nested,depth+1);
        }
      };
      if (keys.length === 1) visit(read(row,keys[0]));
      return { self: body.matches('._highlight_1iev9_55'), timestamp: found.length === 1 ? stamp(read(found[0],'time')) : null, id: messageId };
    });
    // A duplicate key invalidates every occurrence, not just the later row.
    for (const record of messages) if (duplicated.has(record.id)) { record.id = ''; record.self = null; record.timestamp = null; }
    return { state: 'matched', id, type: id.includes('conference') ? 'group' : 'private', messages };
  } catch { return unknown; }
}
function lineZoomIdentity() {
  lineZoomSnapshot = { state: 'unavailable' }; lineZoomMessages = new WeakMap();
  if (typeof contextBridge?.executeInMainWorld !== 'function') return lineZoomSnapshot;
  try { lineZoomSnapshot = contextBridge.executeInMainWorld({ func: readLineZoomMetadataInMainWorld, args: [adapterName] }); } catch { return lineZoomSnapshot; }
  const bodies = all(adapter.incoming).filter(visible).slice(-300);
  if (lineZoomSnapshot?.state !== 'matched' || !Array.isArray(lineZoomSnapshot.messages) || lineZoomSnapshot.messages.length !== bodies.length) return lineZoomSnapshot = { state: 'unavailable' };
  bodies.forEach((body,index) => lineZoomMessages.set(body,lineZoomSnapshot.messages[index]));
  return lineZoomSnapshot;
}
function lineZoomPolicy(element) {
  const metadata = lineZoomMessages.get(element), raw = metadata?.timestamp;
  const milliseconds = typeof raw === 'number' || typeof raw === 'string' ? new Date(raw).getTime() : NaN;
  const known = metadata && typeof metadata.self === 'boolean' && Number.isFinite(milliseconds) && milliseconds >= 0;
  return { self: metadata?.self === true, timestamp: known ? milliseconds / 1000 : null, isOld: known ? milliseconds < historyBoundary : null, historyUnknown: !known, star: false };
}
function lineZoomCapabilityReason() {
  if (!lineZoomAdapter()) return '';
  if ([...messages.values()].some(record => record.historyUnknown)) return '部分消息来源或时间未识别，已暂停对应翻译；尚无可靠新来信提示';
  return adapterName === 'line-business' ? '当前文本适配尚无可靠新来信提示；未确认稳定消息标识，智能回复已暂停' : '当前文本适配尚无可靠新来信提示';
}
function remember(element) {
  observedMessages.add(element);
  const id = messageId(element);
  if (id) observedMessageIds.add(id);
  if (observedMessageIds.size > 2000) observedMessageIds.delete(observedMessageIds.values().next().value);
}
function send(channel, payload) { if (!stopped) ipcRenderer.send(channel, payload); }
// Read fixed platform metadata fields/getters and the native visibility predicate.
// Only a bounded aggregate crosses the isolated bridge; no model writes.
// The original WA badge loop reads the loaded ChatCollection independently of
// the selected conversation. Only aggregate metadata crosses back to the host.
// Do not reproduce its writes to unreadCount or its reads of message bodies.
function readWhatsAppUnreadInMainWorld(includeSchedule = false) {
  const result = (snapshot, nextAuditAt = Date.now() + 1000) => includeSchedule === true ? { snapshot, nextAuditAt } : snapshot;
  const unavailable = reason => { dispose(); return result({ state: 'unavailable', reason }); };
  const slot = Symbol.for('free.rebuild.whatsapp.unread.v1');
  const own = (value, key) => value && (typeof value === 'object' || typeof value === 'function') ? Object.getOwnPropertyDescriptor(value, key) : undefined;
  const read = (value, key) => {
    let at = value;
    for (let depth = 0; at && depth < 8; depth++, at = Object.getPrototypeOf(at)) {
      const descriptor = own(at, key);
      if (descriptor) return Object.hasOwn(descriptor, 'value') ? descriptor.value : typeof descriptor.get === 'function' ? Reflect.apply(descriptor.get, value, []) : undefined;
    }
    return undefined;
  };
  let cached = own(window, slot)?.value;
  const dispose = () => { if (cached) { if (typeof cached.dispose === 'function') cached.dispose(); delete window[slot]; cached = null; } };
  try {
    if (location.origin !== 'https://web.whatsapp.com') return unavailable('origin-unconfirmed');
    const loader = own(window, 'require')?.value || own(window, 'importFn')?.value;
    if (typeof loader !== 'function') return unavailable('module-unavailable');
    const chats = read(Reflect.apply(loader, window, ['WAWebChatCollection']), 'ChatCollection');
    const models = read(chats, '_models');
    const getters = Reflect.apply(loader, window, ['WAWebFrontendChatGetters']);
    const appears = read(getters, 'getShouldAppearInList');
    if (!Array.isArray(models) || models.length > 10000 || typeof appears !== 'function') return unavailable('models-unconfirmed');
    const now = Date.now();
    // Keep a three-second complete audit independent of fast arrival reads.
    // Native change events let bursts re-read only changed metadata between
    // audits; an absent event contract retains the original complete reader.
    if (cached && !cached.matches(loader, chats, models, getters, appears)) dispose();
    const on = read(chats, 'on'), off = read(chats, 'off');
    if (!cached && typeof on === 'function' && typeof off === 'function') {
      const values = new Map(), dirty = new Set(), subscriptions = [];
      let total = 0, auditedAt = -Infinity, expiresAt = Infinity, rebuild = true;
      const changed = chat => { if (values.has(chat)) dirty.add(chat); else rebuild = true; };
      const reset = () => { rebuild = true; };
      const release = () => {
        for (const [name, callback] of subscriptions) { try { Reflect.apply(off, chats, [name, callback]); } catch { /* Disposed native collections can reject listener removal. */ } }
        subscriptions.length = 0;
        window.removeEventListener?.('pagehide', release);
      };
      try {
        for (const name of ['change', 'change:unreadCount', 'change:archive', 'change:mute', 'change:groupType', 'add', 'remove', 'reset']) {
          const callback = name.startsWith('change') ? changed : reset;
          subscriptions.push([name, callback]); Reflect.apply(on, chats, [name, callback]);
        }
        cached = Object.freeze({
          matches: (nextLoader, nextChats, nextModels, nextGetters, nextAppears) => nextLoader === loader && nextChats === chats && nextModels === models && nextGetters === getters && nextAppears === appears && read(chats, 'on') === on && read(chats, 'off') === off,
          dispose: release,
          read: (at, contribution) => {
            const full = rebuild || values.size !== models.length || at < auditedAt || at - auditedAt >= 3000 || at >= expiresAt;
            if (full) { values.clear(); dirty.clear(); total = 0; expiresAt = Infinity; }
            for (const chat of full ? models : dirty) {
              if (!chat || typeof chat !== 'object' || full && values.has(chat)) throw new Error('Invalid native unread model');
              const value = contribution(chat);
              total += value.count - (values.get(chat) || 0);
              values.set(chat, value.count); expiresAt = Math.min(expiresAt, value.expiresAt);
            }
            if (!Number.isSafeInteger(total) || total < 0 || total > 1000000000) throw new Error('Invalid native unread aggregate');
            dirty.clear(); rebuild = false; if (full) auditedAt = at;
            return { snapshot: { state: 'ready', count: total }, nextAuditAt: Math.min(auditedAt + 3000, expiresAt) };
          }
        });
        Object.defineProperty(window, slot, { value: cached, configurable: true });
        window.addEventListener?.('pagehide', release, { once: true });
      } catch {
        release(); cached = null;
        // Subscription failure cannot hide valid metadata. Read it directly.
      }
    }
    const contribution = chat => {
      const excluded = { count: 0, expiresAt: Infinity };
      const archive = read(chat, '__x_archive') ?? read(chat, 'archive');
      // Free filters with !chat.archive; current WA also leaves this field
      // undefined on placeholder models. Do not reject the whole collection.
      if (archive != null && typeof archive !== 'boolean') throw new Error('Invalid native archive flag');
      if (archive) return excluded;
      const included = Reflect.apply(appears, getters, [chat]);
      if (typeof included !== 'boolean') throw new Error('Invalid native list visibility');
      if (!included || (read(chat, '__x_groupType') ?? read(chat, 'groupType')) === 'COMMUNITY') return excluded;
      const mute = read(chat, '__x_mute') ?? read(chat, 'mute');
      const expiration = read(mute, '__x_expiration') ?? read(mute, 'expiration');
      if (!Number.isSafeInteger(expiration) || expiration < -1) throw new Error('Invalid native mute expiration');
      if (expiration === -1) return excluded;
      if (expiration > 0 && now < expiration * 1000) return { count: 0, expiresAt: expiration * 1000 };
      const value = read(chat, '__x_unreadCount') ?? read(chat, 'unreadCount');
      // Free uses Math.abs(chat.unreadCount) || 0. Live WA has plain
      // {sentinel: string} placeholders, which contribute nothing under that
      // rule. Recognize that exact shape without invoking object coercion.
      if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Reflect.ownKeys(value).length === 1 && typeof own(value, 'sentinel')?.value === 'string') return excluded;
      if (!Number.isSafeInteger(value) || Math.abs(value) > 10000000) throw new Error('Invalid native unread count');
      return { count: Math.abs(value), expiresAt: Infinity };
    };
    if (cached) {
      const value = cached.read(now, contribution);
      return includeSchedule === true ? value : value.snapshot;
    }
    let count = 0; const seen = new Set();
    for (const chat of models) {
      if (!chat || typeof chat !== 'object' || seen.has(chat)) return unavailable('models-unconfirmed');
      seen.add(chat); count += contribution(chat).count;
      if (count > 1000000000) return unavailable('models-unconfirmed');
    }
    return result({ state: 'ready', count }, now + 1000);
  } catch { return unavailable('models-unconfirmed'); }
}
function readTelegramUnreadInMainWorld(platform) {
  if (window.top !== window || location.origin !== 'https://web.telegram.org') return { state: 'unavailable', reason: 'origin-unconfirmed' };
  const reader = Object.getOwnPropertyDescriptor(window, Symbol.for('flyme.telegram.context.v1'))?.value;
  if (typeof reader?.unread !== 'function') return { state: 'unavailable', reason: 'module-unavailable' };
  return reader.unread(platform);
}
function readTelegramArrivalsInMainWorld(platform, enabled) {
  const reader=Object.getOwnPropertyDescriptor(window,Symbol.for('flyme.telegram.context.v1'))?.value;
  if(typeof reader?.arrivals==='function')return reader.arrivals(platform,enabled);
  const waiting=document.readyState!=='complete'||performance.now()-(performance.getEntriesByType('navigation')[0]?.domComplete||0)<15000;
  return {state:waiting?'waiting':'unavailable',reason:waiting?'reader-loading':'reader-unavailable',revision:0};
}
function publishTelegramArrivals() {
  if(stopped||!telegramAdapter()||!Number.isSafeInteger(config.configRevision))return;
  let snapshot={state:'waiting',reason:'reader-loading',...telegramArrivalLast};
  try{snapshot=contextBridge.executeInMainWorld({func:readTelegramArrivalsInMainWorld,args:[adapterName,!inspectionOnly()]});}catch{snapshot={state:'unavailable',reason:'native-metadata-unavailable',...telegramArrivalLast};}
  if(Number.isSafeInteger(snapshot.revision)){telegramArrivalLast={revision:snapshot.revision};}
  const signature=JSON.stringify([config.configRevision,snapshot]);if(signature===telegramArrivalSignature)return;
  telegramArrivalSignature=signature;
  send('free:chat:telegram-arrival',{pageToken,configRevision:config.configRevision,source:'telegram-native',...snapshot});
}
function scheduleTelegramArrivals() {
  if(!stopped&&telegramArrivalTimer===null)telegramArrivalTimer=setTimeout(()=>{telegramArrivalTimer=null;publishTelegramArrivals();},40);
}
function publishWhatsAppUnread(fast = false) {
  if (['whatsapp', 'whatsapp-pure'].includes(adapterName)) publishNativeUnread(fast);
}
function publishTelegramUnread() {
  if (telegramAdapter()) publishNativeUnread();
}
function publishNativeUnread(fast = false) {
  const wa = ['whatsapp', 'whatsapp-pure'].includes(adapterName);
  if (stopped || !wa && !telegramAdapter()) return;
  const source = wa ? 'whatsapp-native' : 'telegram-native';
  const now = Date.now();
  // Native arrivals already passed the host's page/account checks. Refresh the
  // actual aggregate promptly; never manufacture unread from arrival counts.
  const due = fast ? Math.min(nextUnreadReadAt, lastUnreadReadAt + 100) : nextUnreadReadAt;
  if (now < due) {
    // Keep the earliest trailing read. A later scan/fallback must not move an
    // existing fast refresh behind another one-second polling interval.
    if (unreadReadTimer === null || due < unreadReadDue) {
      clearTimeout(unreadReadTimer); unreadReadDue = due;
      unreadReadTimer = setTimeout(() => { unreadReadTimer = null; publishNativeUnread(fast); }, due - now);
    }
    return;
  }
  clearTimeout(unreadReadTimer); unreadReadTimer = null; unreadReadDue = 0;
  lastUnreadReadAt = now; nextUnreadReadAt = now + 1000;
  let snapshot = { state: 'unavailable', reason: metadataAllowed() ? 'module-unavailable' : 'inspection-paused' };
  if (metadataAllowed() && typeof contextBridge?.executeInMainWorld === 'function') {
    try {
      if (wa) {
        const result = contextBridge.executeInMainWorld({ func: readWhatsAppUnreadInMainWorld, args: [true] });
        if (!Number.isSafeInteger(result?.nextAuditAt)) throw new Error('Invalid native unread audit deadline');
        snapshot = result.snapshot;
        // Cached incremental reads retain their existing audit deadline. A
        // complete fallback read already audited every model, like Telegram.
        nextUnreadReadAt = Math.min(nextUnreadReadAt, result.nextAuditAt);
      } else snapshot = contextBridge.executeInMainWorld({ func: readTelegramUnreadInMainWorld, args: [adapterName] });
    } catch { /* unavailable, never pretend zero */ }
  }
  const signature = JSON.stringify([source,snapshot]);
  if (signature === unreadSignature) return;
  unreadSignature = signature;
  send('free:chat:unread', { pageToken, source, ...snapshot });
}
ipcRenderer.on('free:chat:refresh-unread', (_event, payload) => {
  if (stopped || !metadataAllowed() || !['whatsapp', 'whatsapp-pure','telegram-k','telegram-z'].includes(adapterName) || !payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length !== 1 || payload.pageToken !== pageToken) return;
  publishNativeUnread(true);
});
// Read native message objects independently of the writable conversation. A stale
// sidebar or a partial history collection must not hide an otherwise valid row.
function readWhatsAppIdentityInMainWorld(contextOnly = false) {
  const own = (value, key) => value && (typeof value === 'object' || typeof value === 'function') ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
  const field = (value,key) => {const receiver=value;for(let depth=0;value&&depth<8;depth++,value=Object.getPrototypeOf(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:typeof descriptor.get==='function'?Reflect.apply(descriptor.get,receiver,[]):undefined;}};
  const shown = element => !!element?.isConnected && !element.closest('[hidden], [aria-hidden="true"]') && element.getClientRects().length > 0;
  let modelSeen = false, editorBindingUnavailable = false;
  const widIdentity = wid => {
    const server = field(wid,'server'), user = field(wid,'user'), serialized = field(wid,'_serialized');
    if (!['c.us','s.whatsapp.net','lid','g.us','newsletter'].includes(server) || typeof user !== 'string' || !/^\d{1,64}(?:-\d{1,64})?$/.test(user) || serialized!==undefined&&serialized!==`${user}@${server}`) return null;
    return {id:`${user}@${server}`,type:server==='g.us'?'group':server==='newsletter'?'channel':'private'};
  };
  // Follow child membership to the committed HostRoot, including a shared
  // bailout subtree whose return pointer still names the other parent. Never
  // choose an alternate because its chat happens to match another UI node.
  const committedPath = fiber => {
    let budget=1024;const memo=new Map(),visiting=new Set();
    const path=node=>{
      if(!node||--budget<0||visiting.has(node))return null;
      if(memo.has(node))return memo.get(node);
      if(own(node,'tag')===3)return own(own(node,'stateNode'),'current')===node?[node]:null;
      visiting.add(node);let result=null;
      const parent=own(node,'return');
      for(const candidate of [parent,own(parent,'alternate')]){
        if(!candidate)continue;
        for(let child=own(candidate,'child');child&&--budget>=0;child=own(child,'sibling')){
          if(child!==node)continue;
          const ancestors=path(candidate);if(ancestors)result=[node,...ancestors];break;
        }
        if(result)break;
      }
      visiting.delete(node);memo.set(node,result);return result;
    };
    return path(fiber)||path(own(fiber,'alternate'));
  };
  const fromElement = (element, names, parse, committedOnly=false) => {
    if (!element) return null;
    const keys=Object.getOwnPropertyNames(element),propsName=keys.find(key=>key.startsWith('__reactProps$'));
    const read=props=>{
      for(const name of names){
        if(!props||!Object.hasOwn(props,name))continue;
        const value=own(props,name);
        if(value&&typeof value==='object')modelSeen=true;
        try{const result=parse(value);if(result)return result;}
        catch{ /* A disposed native object does not erase other rendered messages. */ }
        if(committedOnly){
          // An explicit editor binding owns the draft even when its chat is
          // unreadable. Only a missing binding allows searching its parent.
          editorBindingUnavailable=true;
          return null;
        }
      }
      return undefined;
    };
    let result=read(own(element,propsName));
    if (result!==undefined) return result;
    const fiberName = keys.find(key => key.startsWith('__reactFiber$'));
    let fiber = own(element, fiberName);
    if(names.includes('chat')&&fiber){
      const path=committedPath(fiber);
      if(path){for(const node of path.slice(0,25)){result=read(own(node,'memoizedProps'));if(result!==undefined)return result;}return null;}
      // Keep the old rootless adapter contract for existing header/sidebar
      // readers, but it cannot establish a new editor-only authorization.
      let cursor=fiber,rooted=false;
      for(let depth=0;cursor&&depth<100;depth++,cursor=own(cursor,'return'))if(own(cursor,'alternate')||own(cursor,'tag')===3){rooted=true;break;}
      if(rooted||committedOnly){if(committedOnly)editorBindingUnavailable=true;return null;}
    }
    for (let depth = 0; fiber && depth < 12; depth++, fiber = own(fiber, 'return')) {
      result = read(own(fiber, 'memoizedProps'));
      if (result!==undefined) return result;
    }
    return null;
  };
  try {
    const headers = [...document.querySelectorAll('#main > header')].filter(shown), selected = [...document.querySelectorAll('#pane-side [aria-selected="true"], [role="grid"] [aria-selected="true"]')].filter(element => shown(element) && !element.closest('#main'));
    const chatIdentity=value=>{
      const identity=widIdentity(own(value,'__x_id')||field(value,'id'));if(!identity)return null;
      const aliases=[identity.id],contact=own(value,'__x_contact')||field(value,'contact');
      const phone=identity.type==='private'?widIdentity(field(contact,'phoneNumber')):null;
      if(phone?.type==='private'&&phone.id!==identity.id)aliases.push(phone.id);
      return {...identity,aliases,model:value};
    };
    const same=(a,b)=>!!a&&!!b&&a.type===b.type&&a.aliases.some(id=>b.aliases.includes(id));
    const selectionRoots=selected.filter(node=>!selected.some(other=>other!==node&&(()=>{for(let parent=node.parentElement;parent;parent=parent.parentElement)if(parent===other)return true;return false;})()));
    const selections=selected.map(node=>fromElement(node,['chat'],chatIdentity));
    const active=selectionRoots.length===1?selections.find(Boolean):null;
    const selectedConflict=!!active&&selections.some(value=>value&&!same(active,value));
    const header=headers.length===1?fromElement(headers[0],['chat'],chatIdentity):null;
    const editors=[...document.querySelectorAll('#main footer [contenteditable="true"]')].filter(shown);
    const editor=editors.length===1?fromElement(editors[0],['chat'],chatIdentity,true):null;
    const samePeer=same(header,active);
    const conflict=selectedConflict||header&&active&&!samePeer||header&&editor&&!same(header,editor);
    const state=conflict?'conflict':headers.length>1||selectionRoots.length>1||editors.length>1||editorBindingUnavailable?'incomplete':header&&(editor||active)?'matched':!header&&!active&&!editor&&!modelSeen?'absent':'incomplete';
    // A send/edit boundary needs fresh native header/selection agreement, not
    // an enumeration of historical messages. An absent modern identity still
    // takes the complete reader so native rows cannot become a legacy fallback.
    if (contextOnly && (header || active || editor || modelSeen)) {
      let groupExpiryDisabled=false;
      if(state==='matched'&&header.type==='group'){
        const group=own(header.model,'__x_groupMetadata')??field(header.model,'groupMetadata');
        const duration=own(group,'__x_ephemeralDuration')??field(group,'ephemeralDuration');
        const afterRead=own(group,'__x_afterReadDuration')??field(group,'afterReadDuration');
        const groupId=widIdentity(own(group,'__x_id')??field(group,'id'));
        // Group settings live on groupMetadata. Never infer "off" from an
        // unloaded group or the chat's independent direct-message settings.
        groupExpiryDisabled=groupId?.id===header.id&&duration===0&&(afterRead==null||afterRead===0);
      }
      return {state,...(state==='matched'?{id:header.id,type:header.type}:{}),...(groupExpiryDisabled?{groupExpiryDisabled:true}:{})};
    }
    const aliases=new Set(header?[...header.aliases,...(samePeer?active.aliases:[]),...(same(header,editor)?editor.aliases:[])]:[]);
    const nativeModels=new Map();
    const collectionSnapshot = chat => {try{
      const collection = own(chat, 'msgs')||field(chat,'msgs'), models = own(collection, '_models'), load = own(collection, 'msgLoadState');
      const initial = own(chat, '__x_pendingInitialLoading'), loaded = own(load, '__x_contextLoaded'), noEarlier = own(load, '__x_noEarlierMsgs');
      const flags = ['__x_isLoadingEarlierMsgs', '__x_isLoadingRecentMsgs', '__x_isLoadingAroundMsgs', '__x_isRepairingMsgHistory'].map(key => own(load, key));
      if (!Array.isArray(models)) return { state: 'unavailable' };
      const length = own(models, 'length');
      if (!Number.isInteger(length) || length < 0 || length > 10000) return { state: 'unavailable' };
      const ids = [], unique = new Set();let complete=true;
      for (let index = 0; index < length; index++) try {
        const model=own(models,String(index)),key=own(model,'__x_id')||field(model,'id'),id=field(key,'id'),fromMe=field(key,'fromMe'),remote=widIdentity(field(key,'remote'));
        if(typeof id!=='string'||!id||id.length>200||/[\u0000-\u001f]/.test(id)||typeof fromMe!=='boolean'||!remote){complete=false;continue;}
        nativeModels.set(`${fromMe}:${remote.id}:${id}`,model);
        if(!aliases.has(remote.id)||unique.has(id)){complete=false;continue;}
        unique.add(id);ids.push({id,fromMe});
      }catch{complete=false;}
      if(!complete||typeof initial!=='boolean'||typeof loaded!=='boolean'||typeof noEarlier!=='boolean'||flags.some(value=>typeof value!=='boolean'))return {state:'unavailable'};
      return { state: initial || !loaded || flags.some(Boolean) ? 'loading' : 'ready', noEarlier, ids };
    }catch{return {state:'unavailable'};}};
    let collection=header?collectionSnapshot(header.model):active?collectionSnapshot(active.model):{state:'unavailable'};
    if (samePeer&&active.model !== header.model) {
      const other = collectionSnapshot(active.model);
      if (JSON.stringify(collection) !== JSON.stringify(other)) collection = { state: 'unavailable' };
    }
    const byMessageId = new Map();
    for (const row of [...document.querySelectorAll('#main [data-id][data-testid]')].filter(shown).slice(-300)) try {
      const messageId = row.getAttribute('data-id');
      if (!messageId || messageId.length > 500 || /[\u0000-\u001f]/.test(messageId)) continue;
      const metadata = fromElement(row,['msg','msgKey'],value=>{
        const nested=own(value,'__x_id')||field(value,'id'),key=nested&&typeof nested==='object'?nested:value,fromMe=field(key,'fromMe'),remote=widIdentity(field(key,'remote')),id=field(key,'id');
        if(typeof fromMe!=='boolean'||!remote||typeof id!=='string'||!id||id.length>200||/[\u0000-\u001f]/.test(id)||header&&!aliases.has(remote.id))return null;
        if(messageId!==id){let serialized=field(key,'_serialized');const stringify=field(key,'toString');if(!serialized&&typeof stringify==='function'&&stringify!==Object.prototype.toString)serialized=Reflect.apply(stringify,key,[]);if(messageId!==serialized)return null;}
        const message=key===value?nativeModels.get(`${fromMe}:${remote.id}:${id}`)||value:value;
        const timestamp=own(message,'__x_t')??field(message,'t'),star=own(message,'__x_star')??field(message,'star');
        const ttl=remote.type==='group'&&message!==key?Object.fromEntries(['type','ephemeralDuration','afterReadDuration','expiredTimestamp','kicState'].map(name=>[name,own(message,'__x_'+name)??field(message,name)])):undefined;
        return {fromMe,nativeMessageId:id,nativeRemoteId:remote.id,remoteId:header?.id||remote.id,type:remote.type,aliases:header?[...aliases]:[remote.id],timestamp:Number.isFinite(timestamp)&&timestamp>0?timestamp:null,star:star===true,...(ttl?{ttl}:{})};
      });
      if (metadata) {
        const prior = byMessageId.get(messageId);
        if (byMessageId.has(messageId) && (!prior || prior.fromMe !== metadata.fromMe || prior.remoteId !== metadata.remoteId)) byMessageId.set(messageId, null);
        else byMessageId.set(messageId, { messageId, ...metadata });
      }
    } catch { /* A disposed native row cannot discard another message's metadata. */ }
    const messages=[...byMessageId.values()].filter(Boolean);
    return {state:state==='absent'&&modelSeen?'incomplete':state,...(state==='matched'?{id:header.id,type:header.type}:{}),collection,messages};
  } catch { return { state: 'unavailable' }; }
}
function whatsappModelIdentity(contextOnly = false) {
  if (typeof contextBridge?.executeInMainWorld !== 'function') return { state: 'unavailable' };
  try { return contextBridge.executeInMainWorld({ func: readWhatsAppIdentityInMainWorld, args: [contextOnly] }); }
  catch { return { state: 'unavailable' }; }
}
// Starred drawers can contain messages from several peers and have no composer.
// Accept only a visible row bound to native React message metadata with star=true;
// neither a translated label nor a DOM contact name creates a sendable context.
function readWhatsAppStarredInMainWorld() {
  if(location.origin!=='https://web.whatsapp.com')return [];
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key)?.value:undefined;
  const wid=value=>{const raw=typeof value==='string'?value:own(value,'_serialized')||own(value,'$1');return typeof raw==='string'&&/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(raw)?raw:'';};
  const rows=[];
  try{for(const row of [...document.querySelectorAll('[data-id][data-testid]')].slice(-600)){
    if(!row.isConnected)continue;
    const id=row.getAttribute('data-id');if(typeof id!=='string'||!id||id.length>500)continue;
    const names=Object.getOwnPropertyNames(row).slice(0,150),props=own(row,names.find(key=>key.startsWith('__reactProps$')));
    let model=own(props,'msg')||own(props,'msgKey');
    let fiber=own(row,names.find(key=>key.startsWith('__reactFiber$')));
    for(let depth=0;!model&&fiber&&depth<12;depth++,fiber=own(fiber,'return')){const p=own(fiber,'memoizedProps');model=own(p,'msg')||own(p,'msgKey');}
    const key=own(model,'__x_id')||own(model,'id'),remoteId=wid(own(key,'remote')),short=own(key,'id'),serialized=own(key,'_serialized'),fromMe=own(key,'fromMe'),star=own(model,'__x_star')??own(model,'star'),timestamp=own(model,'__x_t')??own(model,'t');
    if(star!==true||typeof fromMe!=='boolean'||!remoteId||typeof short!=='string'||![short,serialized].includes(id))continue;
    // Most ordinary history rows are not starred. Confirm native metadata
    // before querying layout; visible starred rows still pass the same check.
    if(!row.getClientRects().length||row.closest('[hidden],[aria-hidden="true"]'))continue;
    const prior=rows.find(value=>value.messageId===id);
    if(prior){if(prior.remoteId!==remoteId||prior.fromMe!==fromMe)return [];continue;}
    const ttl=remoteId.endsWith('@g.us')?Object.fromEntries(['type','ephemeralDuration','afterReadDuration','expiredTimestamp','kicState'].map(name=>[name,own(model,'__x_'+name)??own(model,name)])):undefined;
    rows.push({messageId:id,remoteId,fromMe,star:true,timestamp:Number.isFinite(timestamp)&&timestamp>0?timestamp:null,type:remoteId.endsWith('@g.us')?'group':remoteId.endsWith('@newsletter')?'channel':'private',...(ttl?{ttl}:{})});
  }}catch{return [];}
  return rows;
}
function refreshWhatsAppStarred() {
  let values=[];
  if(['whatsapp','whatsapp-pure'].includes(adapterName)&&typeof contextBridge?.executeInMainWorld==='function')try{values=contextBridge.executeInMainWorld({func:readWhatsAppStarredInMainWorld});}catch{}
  const next=new Map((Array.isArray(values)?values:[]).map(value=>[value.messageId,value]));
  // A native star/source change can occur without a DOM mutation. Reconcile
  // discovery then, not on every arrival merely because any star exists.
  if(next.size!==whatsappStarredDirections.size||[...next].some(([id,value])=>{
    const previous=whatsappStarredDirections.get(id);
    return !previous||['remoteId','fromMe','timestamp','type'].some(key=>value[key]!==previous[key]);
  }))fullMessageScan=true;
  whatsappStarredDirections=next;
}
const TELEGRAM_CONTEXT_REASONS=Object.freeze({
  'native-peers-unavailable':'Telegram 原生会话集合正在加载，自动翻译已暂停',
  'native-peer-loading':'Telegram 当前聊天信息正在加载，自动翻译已暂停',
  'no-current-peer':'尚未打开可识别的 Telegram 会话，自动翻译已暂停',
  'native-peer-conflict':'Telegram 原生会话与当前页面正在切换，请稍候',
  'native-type-unknown':'Telegram 原生会话类型尚未识别，自动翻译已暂停',
  'native-module-not-declared':'当前 Telegram 页面尚未提供会话模块，自动翻译等待页面就绪',
  'native-module-loading':'Telegram 原生会话模块正在加载，自动翻译已暂停',
  'native-module-load-failed':'Telegram 原生会话模块加载失败，请刷新账号后重试',
  'native-contract-unavailable':'Telegram 原生会话接口尚未适配当前部署，自动翻译已暂停',
  'login-required':'Telegram 尚未登录，自动翻译已暂停',
  'unsupported-origin':'当前网页不在已适配的 Telegram 来源中，自动翻译已暂停',
  'page-disposed':'Telegram 页面已离开，等待重新加载',
  'native-metadata-unavailable':'Telegram 原生会话元数据暂不可读，自动翻译已暂停'
});
function readTelegramIdentityInMainWorld(platform,candidateId) {
  const reader=window[Symbol.for('flyme.telegram.context.v1')];
  return typeof reader?.read==='function'?reader.read(platform,candidateId):{state:'unavailable',reason:'native-contract-unavailable'};
}
function readTelegramMessagesInMainWorld(platform,candidateId,includeFrontier) {
  const reader=window[Symbol.for('flyme.telegram.context.v1')];
  return typeof reader?.messages==='function'?reader.messages(platform,candidateId,includeFrontier):{state:'unavailable',messages:[],frontier:null};
}
function refreshTelegramMessages(includeFrontier=false,peer=context.conversationId) {
  telegramMessageMetadata=new Map();
  if(!peer||typeof contextBridge?.executeInMainWorld!=='function')return;
  let snapshot;
  try{snapshot=contextBridge.executeInMainWorld({func:readTelegramMessagesInMainWorld,args:[adapterName,peer,includeFrontier]});}
  catch{return;}
  if(snapshot?.state!=='ready'||!Array.isArray(snapshot.messages)||snapshot.messages.length>300)return;
  for(const value of snapshot.messages)if(/^[1-9]\d*$/.test(value?.messageId||'')&&Number.isSafeInteger(Number(value.messageId))&&typeof value.self==='boolean'&&(value.timestamp===null||Number.isSafeInteger(value.timestamp)&&value.timestamp>0))telegramMessageMetadata.set(value.messageId,value);
  if(includeFrontier&&Number.isSafeInteger(snapshot.frontier)&&snapshot.frontier>0)telegramIncomingFrontier=Math.max(telegramIncomingFrontier??0,snapshot.frontier);
}
function telegramModelIdentity(candidateId) {
  if(typeof contextBridge?.executeInMainWorld!=='function')return {state:'unavailable',reason:'native-contract-unavailable'};
  let value;
  try{value=contextBridge.executeInMainWorld({func:readTelegramIdentityInMainWorld,args:[adapterName,candidateId]});}
  catch{return {state:'unavailable',reason:'native-metadata-unavailable'};}
  const reason=Object.hasOwn(TELEGRAM_CONTEXT_REASONS,value?.reason)?value.reason:'native-metadata-unavailable';
  if(value?.state!=='matched')return {state:['absent','conflict'].includes(value?.state)?value.state:'unavailable',reason};
  if(!/^-?[1-9]\d{0,19}$/.test(value.id||'')||!['private','group','channel','unknown'].includes(value.type))return {state:'unavailable',reason:'native-contract-unavailable'};
  return {state:'matched',id:value.id,type:value.type,...(value.type==='group'&&value.groupExpiryDisabled===true?{groupExpiryDisabled:true}:{}),...(value.type==='unknown'?{reason:Object.hasOwn(TELEGRAM_CONTEXT_REASONS,value.reason)?value.reason:'native-type-unknown'}:{})};
}
function whatsappMessageSourceId(metadata,bound) {
  // Native aliases establish the same peer; existing local settings determine
  // the read policy. PN wins a dual-setting conflict without merging records.
  const aliases=[...metadata.aliases].sort((a,b)=>Number(a.endsWith('@lid'))-Number(b.endsWith('@lid'))||a.localeCompare(b));
  const configured=aliases.find(id=>Object.hasOwn(config.conversationTypes||{},id));
  return bound&&aliases.includes(bound)&&(!configured||bound===configured)?bound:configured||aliases[0];
}
const WHATSAPP_CONTEXT_REASONS=Object.freeze({
  conflict:'当前聊天对象正在切换或识别结果不一致，请稍候再发送',
  incomplete:'当前聊天识别接口暂不可用，尚未确认发送对象',
  unavailable:'当前聊天识别接口暂不可用，尚未确认发送对象'
});
function unidentifiedConversationCode() {
  if(['whatsapp','whatsapp-pure'].includes(adapterName)){
    if(whatsappSnapshot.state==='conflict')return 'conversation-conflict';
    if(['incomplete','unavailable'].includes(whatsappSnapshot.state))return 'conversation-unavailable';
  }
  return 'unidentified-conversation';
}
function detectContext(contextOnly = false) {
  if (inspectionOnly()) return { conversationId: '', conversationKey: '', conversationType: 'unknown', reason: '只读检查期间不读取聊天对象或正文' };
  if(!contextOnly)refreshWhatsAppStarred();
  const element = composer();
  let id = '', type = 'unknown', identityReason = '', groupExpiryDisabled=false;
  // Reading a native peer/message does not require a writable editor.
  // A new-contact or read-only pane can expose the stable peer before its footer.
  if (adapter && (element || ['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(adapterName))) {
    if (adapterName === 'whatsapp' || adapterName === 'whatsapp-pure') {
      const model = whatsappModelIdentity(contextOnly);
      if(!contextOnly){
        whatsappSnapshot = model;
        // Metadata-only header/selection changes must not retarget an in-flight
        // read. Reuse the existing row binding while a native alias confirms it.
        const bindings=new Map([...messages.values()].filter(value=>value.sourceKind==='native-message').map(value=>[value.id,value.sourceConversationId]));
        whatsappMessageDirections = new Map((Array.isArray(model?.messages)?model.messages:[]).map(value=>{
          const bound=bindings.get(`${adapterName}:${value.nativeRemoteId}:${value.fromMe?'self':'incoming'}:${value.nativeMessageId}`);
          value.remoteId=whatsappMessageSourceId(value,bound);
          return [value.messageId,value];
        }));
      }
      if (model?.state === 'matched') { id = model.id; type = model.type;groupExpiryDisabled=model.groupExpiryDisabled===true; }
      else identityReason=WHATSAPP_CONTEXT_REASONS[model?.state]||'';
      // Message data-id contains the chat JID, not the displayed contact name.
      // Legacy DOM/JID is a fallback only when no modern model was found. A
      // modern conflict must never be "resolved" with stale message IDs.
      if (!id && model?.state === 'absent') {
        const nodes = [...all(adapter.active).filter(node => visible(node) && !node.closest('#main')), element?.closest('[data-id]'), ...all('#main [data-id]').filter(visible)];
        const ids = new Set(nodes.filter(Boolean).map(node => node.getAttribute('data-id')?.match(/(?:^|_)([\d-]+@(?:c\.us|s\.whatsapp\.net|g\.us|lid|newsletter))(?=_|$)/)?.[1]).filter(Boolean));
        if (ids.size === 1) { id = [...ids][0]; type = id.endsWith('@g.us') ? 'group' : id.endsWith('@newsletter') ? 'channel' : 'private'; }
      }
    } else if (adapterName === 'telegram-k' || adapterName === 'telegram-z') {
      const active = find(adapter.active), root = (element||find(adapter.readRoot))?.closest('[data-peer-id], [data-chat-id]');
      const value = root?.getAttribute('data-peer-id') || root?.getAttribute('data-chat-id') || active?.getAttribute('data-peer-id') || active?.getAttribute('data-chat-id') || location.hash.match(/^#(-?\d+)(?:$|[/?_])/u)?.[1];
      const native=telegramModelIdentity(/^-?[1-9]\d{0,19}$/.test(value||'')?value:undefined);
      if(native.state==='matched'){
        id=native.id;type=native.type;groupExpiryDisabled=native.groupExpiryDisabled===true;
        refreshTelegramMessages(false,id);
        if(type==='unknown')identityReason=TELEGRAM_CONTEXT_REASONS[native.reason];
      }else{telegramMessageMetadata.clear();identityReason=TELEGRAM_CONTEXT_REASONS[native.reason];}
    } else if (googleAdapter()) {
      const identity = googleIdentity(); id = identity.id; type = identity.type;
    } else if (lineZoomAdapter()) {
      const identity = lineZoomIdentity();
      if (identity?.state === 'matched') { id = identity.id; type = identity.type; }
    } else if (adapterName === 'demo' || adapterName === 'custom') {
      // This explicit opt-in marker belongs to the local demo/custom page contract.
      const marker = element.closest('[data-free-conversation]');
      const value = marker?.getAttribute('data-free-conversation');
      if (value && value.length <= 300 && !/[\u0000-\u001f]/u.test(value)) {
        id = value;
        const kind = marker.getAttribute('data-free-conversation-type');
        if (['private', 'group', 'channel'].includes(kind)) type = kind;
      }
    }
  }
  const key = id ? `${adapterName}:${id}` : '';
  if (id && type === 'unknown') {
    const manual = config.conversationTypes?.[id] ?? config.conversationTypes?.[key];
    const kind = typeof manual === 'string' ? manual : manual?.kind;
    if (['private', 'group'].includes(kind)) { type = kind; identityReason = ''; }
  }
  return { conversationId: id, conversationKey: key, conversationType: type, ...(contextOnly&&groupExpiryDisabled?{groupExpiryDisabled:true}:{}),reason: identityReason||(!id ? '尚未识别稳定会话标识，自动翻译已暂停' : type === 'unknown' ? '会话类型未知，请在本地标记私聊或群聊；自动翻译已暂停' : '') };
}
function conversationKey() { return detectContext(true).conversationKey; }
function closeTranslationMenu() { if(translationMenu){translationMenu.node.remove();document.removeEventListener('click',translationMenu.outside);translationMenu=null;} }
function clearMessages() { activeTranslations=0;messageReplyRequest=null;clearComposerStatus();closeTranslationMenu();for (const [element,record] of messages) discardIncomingMessage(element,record); }
function whatsappSender(element) {
  const legacy = element.closest('.message-in, .message-out');
  const row = element.closest('[data-id]');
  const native=whatsappMessageDirections.get(row?.getAttribute('data-id'));
  if(native?.nativeMessageId)return native.fromMe?'self':'other';
  const starred=whatsappStarredDirections.get(row?.getAttribute('data-id'));
  if(starred)return starred.fromMe?'self':'other';
  if (!row || !row.closest('#main')) return legacy && whatsappSnapshot.state === 'absent' ? legacy.classList.contains('message-out') ? 'self' : 'other' : '';
  const marker = name => [...row.querySelectorAll(`[data-testid="${name}"]`)].some(node => node.closest('[data-id]') === row);
  const incoming = marker('tail-in'), outgoing = marker('tail-out');
  if (whatsappSnapshot.state === 'matched') {
    const metadata = whatsappMessageDirections.get(row.getAttribute('data-id'));
    if (!metadata || metadata.remoteId !== context.conversationId) return '';
    const sender = metadata.fromMe ? 'self' : 'other';
    if (incoming && outgoing || incoming && sender !== 'other' || outgoing && sender !== 'self' || legacy && legacy.classList.contains('message-out') !== metadata.fromMe) return '';
    return sender;
  }
  if (whatsappSnapshot.state !== 'absent') return '';
  if (legacy) return legacy.classList.contains('message-out') ? 'self' : 'other';
  const remote = row.getAttribute('data-id')?.match(/(?:^|_)([\d-]+@(?:c\.us|s\.whatsapp\.net|g\.us|lid|newsletter))(?=_|$)/)?.[1];
  if (remote !== context.conversationId) return '';
  return incoming !== outgoing ? incoming ? 'other' : 'self' : '';
}
function renderedMessages(root = document) {
  // ponytail: only the last 300 rendered texts are scanned; virtualized history is handled when mounted.
  const wa=['whatsapp','whatsapp-pure'].includes(adapterName);
  const selector=adapter&&(wa||adapterName==='telegram-k'?adapter.context:adapter.incoming);
  const candidates=selector?[...(root.matches?.(selector)?[root]:[]),...root.querySelectorAll(selector)]:[];
  if(wa&&whatsappStarredDirections.size){
    const rows=[...(root.matches?.('[data-id][data-testid]')?[root]:[]),...root.querySelectorAll('[data-id][data-testid]')];
    for(const row of rows)if(whatsappStarredDirections.has(row.getAttribute('data-id')))for(const element of row.querySelectorAll('.selectable-text, [data-testid~="selectable-text"]'))if(!candidates.includes(element))candidates.push(element);
  }
  const elements = candidates.filter(element => visible(element) && !element.closest('.is-service, [data-free-translation], [data-testid="msg-meta"]') && (wa||telegramAdapter()?true:googleAdapter()?!!googleDirection(element):lineZoomAdapter()?lineZoomMessages.has(element):!element.closest('.is-out, .own, .message-out'))).slice(-300);
  if (adapterName !== 'google-chat') return elements;
  // Original Google Chat chooses one text container per message row.
  const rows = new Set(); return elements.filter(element => { const row = element.closest(adapter.contextRoot); if (rows.has(row)) return false; rows.add(row); return true; });
}
function outermostMessageElements(elements) {
  const candidates=new Set(elements);
  return elements.filter(element=>{
    // parentElement follows the same DOM tree as contains(), without crossing
    // shadow roots. Keep candidate order and discard only nested candidates.
    for(let parent=element.parentElement;parent;parent=parent.parentElement)if(candidates.has(parent))return false;
    return true;
  });
}
const whatsappBodyRow = element => element.closest('[data-id]') || element.closest('.message-in, .message-out') || element;
function whatsappMessageContent(element) {
  const row=whatsappBodyRow(element);
  // The bounded page candidates discover rows; every caller then reads the same
  // whole physical row, so a discovery cutoff cannot upload a partial caption.
  const selector=whatsappStarredDirections.has(row.getAttribute('data-id'))?'.selectable-text, [data-testid~="selectable-text"]':adapter.context;
  const candidates=[...row.querySelectorAll(selector)];
  if(element===row&&row.matches(selector))candidates.unshift(row);
  const selected=candidates.filter(node=>visible(node)&&whatsappBodyRow(node)===row&&!node.closest(MESSAGE_NON_BODY+', .is-service'));
  let sender;
  for(const node of selected){const direction=whatsappSender(node);if(!direction||sender&&direction!==sender)return {element:null,row,text:'',unavailable:true};sender=direction;}
  const roots=selected.filter(node=>!selected.some(other=>other!==node&&other.contains(node)));
  const parts=roots.map(node=>({node,text:messageText(node)})).filter(part=>part.text);
  return {element:parts.at(-1)?.node||roots.at(-1)||null,row,sender,text:parts.map(part=>part.text).join('\n')};
}
function whatsappMessageContents(candidates) {
  const rows=new Map();
  for(const element of candidates){const row=whatsappBodyRow(element);if(!rows.has(row))rows.set(row,element);}
  return [...rows.values()].map(element=>whatsappMessageContent(element));
}
function whatsappGroupLifetime(metadata) {
  const ttl=metadata?.ttl;
  // A msgKey or partial model cannot establish whether this message may be cached.
  if(!ttl)return {ephemeral:true};
  const {type,ephemeralDuration,afterReadDuration,expiredTimestamp,kicState}=ttl;
  const fields=[ephemeralDuration,afterReadDuration,expiredTimestamp];
  if(fields.some(value=>value!=null&&(!Number.isSafeInteger(value)||value<0)))return {ephemeral:true};
  if(type==='revoked'||type==='protocol')return {ephemeral:true,unsupportedEphemeral:true};
  if(!fields.some(value=>value>0))return type||fields.some(value=>value===0)?{}:{ephemeral:true};
  if(type&&type!=='chat')return {ephemeral:true,unsupportedEphemeral:true};
  // WAWebMsgGetters prefers the explicit native deadline. Kept messages
  // remain visible after that deadline, still without storing their text.
  const deadline=expiredTimestamp||((metadata.timestamp>0&&ephemeralDuration>0)?metadata.timestamp+ephemeralDuration:0);
  return {ephemeral:true,...(deadline&&kicState!=='KEPT'&&Number.isSafeInteger(deadline*1000)?{expiresAt:deadline*1000}:{})};
}
function messagePolicy(element,isNew) {
  if (googleAdapter()) return { self: googleDirection(element) === 'self', ...googleHistory(element), star: false };
  if (lineZoomAdapter()) return lineZoomPolicy(element);
  if (telegramAdapter()) {
    const value=telegramMessageNumber(element),metadata=value===null?null:telegramMessageMetadata.get(String(value)),timestamp=metadata?.timestamp??null;
    const lifetime=context.conversationType==='group'&&metadata?.ephemeral!==false?{ephemeral:true,...(metadata?.unsupportedEphemeral?{unsupportedEphemeral:true}:{}),...(Number.isSafeInteger(metadata?.expiresAt)&&metadata.expiresAt>0?{expiresAt:metadata.expiresAt}:{})}:{};
    return {self:metadata?.self===true,timestamp,star:false,isOld:timestamp===null||timestamp*1000<historyBoundary,historyUnknown:timestamp===null,...lifetime};
  }
  if(['whatsapp','whatsapp-pure'].includes(adapterName)) {
    const rowId=element.closest('[data-id]')?.getAttribute('data-id'),native=whatsappMessageDirections.get(rowId),starred=whatsappStarredDirections.get(rowId),metadata=native?.nativeMessageId?native:starred||native;
    const source=native?.nativeMessageId?native:starred;
    const lifetime=(source?.type||context.conversationType)==='group'?whatsappGroupLifetime(metadata):{};
    return {self:whatsappSender(element)==='self',timestamp:metadata?.timestamp??null,star:metadata?.star??null,isOld:metadata?.star===true?false:Number.isFinite(metadata?.timestamp)?metadata.timestamp*1000<historyBoundary:null,...lifetime,...(source?{sourceConversationId:source.remoteId,sourceConversationKey:adapterName+':'+source.remoteId,sourceConversationType:source.type,...(source===native?{sourceKind:'native-message'}:{})}:{})};
  }
  return {self:false,isOld:!isNew};
}
function skipMessageTranslation(text) {
  const value=text.trim();
  return !value||/^[~|$￥^=><\s\d+\-*/.😀-🙏\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F018}-\u{1F270}\u{1F300}-\u{1F5FF}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1FA70}-\u{1FAFF}\u{1F3FB}-\u{1F3FF}]+$/u.test(value)||/^[\s\d\p{P}\p{Emoji}❤️^]+$/u.test(value)||/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value)||/^https?:\/\/[^\s/$.?#].[^\s]*$/.test(value)||/^(?=.*\d)(?=.*[a-zA-Z])[\da-zA-Z]{10,}$/.test(value);
}
function modernWhatsApp() { return ['whatsapp', 'whatsapp-pure'].includes(adapterName) && whatsappSnapshot.state === 'matched'; }
function whatsappIncomingPauseReason() {
  if (!modernWhatsApp()) return '';
  if (whatsappSnapshot.collection?.state === 'unavailable' || !whatsappSnapshot.collection) return '无法确认 WhatsApp 消息集合与加载状态，来信翻译已暂停；发送翻译仍可使用';
  if (whatsappSnapshot.collection.state !== 'ready') return 'WhatsApp 消息历史正在加载，来信翻译已暂停；发送翻译仍可使用';
  if (whatsappIncomingBaseline?.lost) return 'WhatsApp 消息顺序锚已变化，来信翻译已暂停；请重新进入会话重建基线';
  if (!whatsappIncomingBaseline && !whatsappSnapshot.collection.ids.length && !whatsappSnapshot.collection.noEarlier) return '尚不能确认 WhatsApp 空消息列表是否加载完成，来信翻译已暂停；发送翻译仍可使用';
  return '';
}
function synchronizeWhatsAppBaseline() {
  if (!modernWhatsApp()) return;
  if (whatsappSnapshot.collection?.state === 'loading' && whatsappIncomingBaseline) {
    // Collection additions during a load may be recent history or concurrent
    // arrivals. Without evidence distinguishing them, freeze them as baseline.
    for (const value of whatsappSnapshot.collection.ids || []) if (!whatsappIncomingBaseline.known.has(value.id)) {
      whatsappIncomingBaseline.known.add(value.id);
      whatsappIncomingBaseline.suppressedDuringLoad = true;
      if (whatsappIncomingBaseline.known.size > 10000) { whatsappIncomingBaseline.lost = true; break; }
    }
  }
  if (whatsappIncomingPauseReason()) return;
  const ids = whatsappSnapshot.collection.ids;
  if (!whatsappIncomingBaseline) {
    whatsappIncomingBaseline = { tail: ids.at(-1)?.id || '', known: new Set(ids.map(value => value.id)), eligible: new Set(), lost: false };
    baselineNeeded = false;
    return;
  }
  const baseline = whatsappIncomingBaseline;
  // The real model collection and DOM order agree. Initial history is prepended,
  // even while every loading flag is false; only IDs after the previous tail are new.
  const frontier = baseline.tail ? ids.findIndex(value => value.id === baseline.tail) : -1;
  if (baseline.tail && frontier < 0 || !baseline.tail && ids.length && !whatsappSnapshot.collection.noEarlier) { baseline.lost = true; return; }
  for (let index = 0; index < ids.length; index++) {
    const value = ids[index];
    if (!baseline.known.has(value.id) && index > frontier) baseline.eligible.add(value.id);
    baseline.known.add(value.id);
  }
  baseline.tail = ids.at(-1)?.id || baseline.tail;
  // Bound local metadata. Evicting an old ID cannot recreate eligibility: the tail
  // still has to be present and an unseen ID must occur after that tail.
  while (baseline.known.size > 10000) baseline.known.delete(baseline.known.values().next().value);
  while (baseline.eligible.size > 10000) baseline.eligible.delete(baseline.eligible.values().next().value);
}
const telegramAdapter = () => adapterName === 'telegram-k' || adapterName === 'telegram-z';
function telegramMessageNumber(element) {
  const attribute=adapterName==='telegram-k'?'data-mid':'data-message-id';
  const raw=element.closest(`[${attribute}]`)?.getAttribute(attribute);
  // Both Telegram clients use increasing server IDs inside one peer. Pending
  // local sends (including tweb's fractional temporary IDs) are not a frontier.
  if(!/^[1-9]\d*$/.test(raw||''))return null;
  const value=Number(raw);return Number.isSafeInteger(value)?value:null;
}
function telegramDirection(element) {
  const id=telegramMessageNumber(element),metadata=id===null?null:telegramMessageMetadata.get(String(id));
  return typeof metadata?.self==='boolean' ? metadata.self?'self':'other' : '';
}
function advanceTelegramFrontier() {
  if(!telegramAdapter())return;
  // Include own messages: their IDs also bound older incoming history. Never
  // lower the boundary when virtualization removes the latest physical row.
  for(const row of all(adapterName==='telegram-k'?'.bubbles .bubble[data-mid]':'.MessageList [data-message-id]')){
    if(!visible(row))continue;
    const value=telegramMessageNumber(row);
    if(value!==null)telegramIncomingFrontier=Math.max(telegramIncomingFrontier??0,value);
  }
}
function captureBaseline() {
  if (inspectionOnly()) return;
  if (modernWhatsApp()) {
    whatsappIncomingBaseline = null;
    baselineNeeded = true;
    synchronizeWhatsAppBaseline();
    return;
  }
  if(telegramAdapter()){telegramBaselineSecond=Math.floor(Date.now()/1000);refreshTelegramMessages(true);}
  const elements = renderedMessages();
  elements.forEach(remember); lastMessage = elements.at(-1) || null; baselineNeeded = false;
  advanceTelegramFrontier();
}
function whatsappIncomingStatusReason() {
  if([...whatsappMessageDirections.values()].some(value=>value.nativeMessageId))return '';
  return whatsappIncomingPauseReason() || (whatsappIncomingBaseline?.suppressedDuringLoad ? '历史加载期间出现的消息已保留原文；未能确认新旧，请核对这批消息' : '');
}
let telegramSendWarmKey;
function refreshContext() {
  const next = detectContext();
  if (JSON.stringify(next) !== JSON.stringify(context)) {
    invalidate('聊天对象已变化'); generation++;
    if(['whatsapp','whatsapp-pure'].includes(adapterName)){
      messageReplyRequest=null;clearComposerStatus();closeTranslationMenu();
      for(const [element,record]of messages)if(record.ephemeral||!record.sourceConversationId)discardIncomingMessage(element,record);
    }else{incomingGeneration++;clearMessages();}
    lastMessage = null; lastConversation = next.conversationKey; whatsappIncomingBaseline = null; telegramIncomingFrontier = null;telegramBaselineSecond=null;telegramMessageMetadata.clear();
    if (auxiliaryInput) auxiliaryInput.value = '';
    context = next; captureBaseline(); recordDiagnostic('context', 'state-changed'); send('free:chat:context', context);
  }
  if(adapterName==='telegram-z'&&!inspectionOnly()&&telegramSendWarmKey!==context.conversationKey){telegramSendWarmKey=context.conversationKey;try{contextBridge.executeInMainWorld({func:readTelegramSendStateInMainWorld,args:[context.conversationId]});}catch{/* A send gesture retries and reports unavailable native settings explicitly. */}}
  return context;
}
function translationPauseReason() {
  if (context.reason) return context.reason;
  if (config.conversationKey !== undefined && config.conversationKey !== context.conversationKey) return '正在加载当前聊天对象配置，自动翻译已暂停';
  return context.conversationType !== 'private' && config.translation?.group !== true ? '群组/频道翻译已关闭，消息不会发往翻译服务' : '';
}
function incomingGroupEnabled(record) {
  const source=record?.sourceConversationId,kind=source?record.sourceConversationType:context.conversationType;
  if(!['group','channel'].includes(kind))return true;
  if(config.accountGroupTranslation===false)return false;
  // A native/search row can belong to another conversation. Its override is
  // resolved by the host; the current chat's group setting cannot replace it.
  return !!source&&record.sourceConversationKey!==context.conversationKey||config.translation?.group===true;
}
function outgoingTranslationEnabled() { return config.translation?.outgoing===true&&incomingGroupEnabled(); }
function incomingAllowed(record) { return !!adapter && !config.settings?.readOnlyInspection && incomingGroupEnabled(record) && ((record?.sourceKind==='native-message'||record?.star===true)&&record.sourceConversationId&&['whatsapp','whatsapp-pure'].includes(adapterName)||(['whatsapp','whatsapp-pure'].includes(adapterName)||config.translation?.incoming&&config.serviceReady) && !translationPauseReason() && !whatsappIncomingPauseReason()); }
function incomingDisplayEnabled(record) { return config.translation?.incoming===true&&incomingGroupEnabled(record)&&record?.manual!=='received'; }
function whatsappContextRowMatches(element) {
  // WhatsApp also marks header/contact text as selectable. Only a real message
  // row can contribute AI context; UI labels must never be read as messages.
  if(!element.closest('[data-id], .message-in, .message-out'))return false;
  const id=element.closest('[data-id]')?.getAttribute('data-id'),native=whatsappMessageDirections.get(id);
  const source=native?.nativeMessageId?native:whatsappStarredDirections.get(id);
  // Mixed/starred rows may translate independently, but are not this chat's context.
  return !source||source.remoteId===context.conversationId||source===native&&native.aliases?.includes(source.remoteId)&&native.aliases.includes(context.conversationId);
}
function readContext(expectedKey,replyId) {
  if(inspectionOnly())throw new Error('只读结构检查期间不读取聊天正文');
  if (adapter?.stableMessageIds === false) throw new Error('当前平台尚未确认稳定消息标识，聊天上下文和逐消息智能回复已暂停');
  const element = composer(), key = context.conversationKey, revision = generation, href = location.href;
  if (!key || expectedKey !== key || !visible(element)) throw new Error('当前聊天对象或输入框已变化，请重新选择会话');
  const bothSides = !!adapter.contextSelf || telegramAdapter();
  const reply=replyId?messageReplyRequest:null;
  if(replyId&&(!reply||reply.replyId!==replyId||!validMessageReply(reply)))throw new Error('消息、草稿或聊天对象已变化，请重新生成');
  if(reply&&!bothSides)throw new Error('当前平台尚未确认双向消息来源，逐消息智能回复未读取正文');
  const wa=['whatsapp','whatsapp-pure'].includes(adapterName);
  const candidates = all(adapter.context || adapter.incoming).filter(node => visible(node) && !node.closest('[data-free-translation], [data-free-draft-controls], .is-service, .reply, .reply-message, .quoted-mention, blockquote') && (!wa||!node.closest(MESSAGE_NON_BODY)&&whatsappContextRowMatches(node)) && (bothSides || !node.closest('.is-out, .own, .message-out'))).slice(-300)
    .filter(node=>!(wa||telegramAdapter())||!messagePolicy(node,false).ephemeral);
  if(reply)return readReplyContext(reply,candidates,key);
  const rows = new Map();
  if(wa){
    for(const body of whatsappMessageContents(candidates)){
      if(body.unavailable)continue;
      if(body.text)rows.set(body.row,{sender:body.sender,parts:[body.text]});
    }
  }else for (const node of candidates) {
    if (candidates.some(other => other !== node && other.contains(node))) continue;
    const row = adapter.contextRoot ? node.closest(adapter.contextRoot) : node;
    if (!row) continue;
    if (lineZoomAdapter() && lineZoomPolicy(node).historyUnknown) throw new Error('消息来源或时间尚未确认，未读取聊天上下文');
    const sender = telegramAdapter() ? telegramDirection(node) : lineZoomAdapter() ? lineZoomPolicy(node).self ? 'self' : 'other' : bothSides && row.matches(adapter.contextSelf) ? 'self' : 'other';
    if(telegramAdapter()&&!sender)throw new Error('Telegram 消息原生来源尚未确认，未读取聊天上下文');
    if (!sender) continue;
    if (!rows.has(row)) rows.set(row, { sender, parts: [] });
    const text = messageText(node);
    if (text) rows.get(row).parts.push(text);
  }
  const ids = new Set(), collected = [];
  for (const [row, value] of rows) {
    const id = row.matches('[data-id], [data-message-id], [data-mid]') ? messageId(row) : '';
    if (id && ids.has(id)) continue;
    if (id) ids.add(id);
    const text = value.parts.join('\n').trim();
    if (text) collected.push({ sender: value.sender, text });
  }
  if (revision !== generation || href !== location.href || !element.isConnected || composer() !== element || conversationKey() !== key) throw new Error('读取期间聊天对象或输入框已变化，请重试');
  const selected=[];for(let index=collected.length-1;index>=0&&selected.length<10;index--)if(!appendReplyContext(selected,collected[index].sender,collected[index].text))break;
  return { conversationKey: key, messages: selected.reverse(), scope: bothSides ? 'both-sides' : 'incoming-only', scopeReason: (bothSides ? '仅包含当前页面可识别的收发正文，不含未挂载历史' : '仅包含已配置来信选择器匹配的正文，不推断本人消息，也不含未挂载历史')+'；最近至多10条完整文本，总计含X/Y前缀及换行不超过30000字符，不截断单条' };
}
function readReplyContext(reply,candidates,key){
  // The clicked message authorizes this conversation, not a historical cutoff.
  // Read original text from the latest ten mounted rows, preserving both speakers.
  const rows=new Map();
  for(const node of candidates){if(candidates.some(other=>other!==node&&other.contains(node)))continue;const row=['whatsapp','whatsapp-pure'].includes(adapterName)?whatsappBodyRow(node):adapter.contextRoot?node.closest(adapter.contextRoot):node;if(!row)continue;if(!rows.has(row))rows.set(row,[]);rows.get(row).push(node);}
  const ordered=[...rows],anchor=['whatsapp','whatsapp-pure'].includes(adapterName)?whatsappBodyRow(reply.anchor):adapter.contextRoot?reply.anchor.closest(adapter.contextRoot):reply.anchor;
  if(!anchor)throw new Error('所选消息锚点已消失，未发送给AI');
  if(!reply.text.trim())throw replyContextError('SMART_REPLY_CONTEXT_INVALID');
  const anchorSender=['whatsapp','whatsapp-pure'].includes(adapterName)?whatsappSender(reply.anchor):telegramAdapter()?telegramDirection(reply.anchor):lineZoomAdapter()?lineZoomPolicy(reply.anchor).self?'self':'other':anchor.matches(adapter.contextSelf)?'self':'other';
  if(anchorSender!=='other')throw new Error('所选消息来源已变化，未发送给AI');
  const selected=[],ids=new Set();
  for(let index=ordered.length-1;index>=0&&selected.length<10;index--){
    const [row,nodes]=ordered[index],parts=[];let sender;
    if(['whatsapp','whatsapp-pure'].includes(adapterName)){
      const body=whatsappMessageContent(nodes[0]);
      if(body.unavailable)throw new Error('上下文存在未确认来源的消息，未发送给AI');
      const text=body.text;
      if(text){sender=whatsappSender(body.element);if(!sender)throw new Error('上下文存在未确认来源的消息，未发送给AI');parts.push(text);}
    }else for(const node of nodes){
      if(lineZoomAdapter()&&lineZoomPolicy(node).historyUnknown)throw new Error('消息来源或时间尚未确认，未读取聊天上下文');
      const text=messageText(node);if(!text.trim())continue;
      const source=telegramAdapter()?telegramDirection(node):lineZoomAdapter()?lineZoomPolicy(node).self?'self':'other':row.matches(adapter.contextSelf)?'self':'other';
      if(!source||sender&&sender!==source)throw new Error('上下文存在未确认来源的消息，未发送给AI');sender=source;parts.push(text);
    }
    const text=parts.join('\n').trim();if(!text)continue;
    if(!appendReplyContext(selected,sender,text))break;
    const id=messageId(row);if(id&&ids.has(id))throw new Error('上下文消息标识重复，未发送给AI');if(id)ids.add(id);
  }
  if(!validMessageReply(reply))throw new Error('读取期间消息、草稿或聊天对象已变化，未发送给AI');
  return {conversationKey:key,messages:selected.reverse(),scope:'both-sides',scopeReason:'当前会话最近至多10条已加载双方原文，不足10条按实际条数；不含未加载历史；含X/Y前缀与换行总计不超过30000字符，不截断单条',replyId:reply.replyId,emotion:'正常'};
}
function localCapabilityPayload(){return {pageToken,configRevision:config.configRevision,conversationId:context.conversationId,conversationKey:context.conversationKey};}
function clearComposerStatus() {
  if (!composerStatus) return;
  composerStatusObserver?.disconnect(); composerStatusObserver = null;
  window.removeEventListener('resize', positionComposerStatus);
  window.removeEventListener('scroll', positionComposerStatus, true);
  composerStatus.remove(); composerStatus = null; composerStatusTarget = null;
}
function positionComposerStatus() {
  if (!composerStatus || !presentationActive) return;
  const target = composerStatusTarget;
  if (!target?.isConnected || !visible(target)) { composerStatus.hidden = true; return; }
  const rect = target.getBoundingClientRect();
  composerStatus.hidden = false;
  const size = composerStatus.getBoundingClientRect(), gap = 6;
  const top = rect.top >= size.height + gap ? rect.top - size.height - gap : rect.bottom + gap;
  // Never place the status over the draft, even in an unusually small viewport.
  if (top + size.height > window.innerHeight) { composerStatus.hidden = true; return; }
  composerStatus.style.top = `${top}px`;
  composerStatus.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - size.width - 8))}px`;
}
function composerStatusContent() {
  if (pending?.stagedNative || pending?.inputMode === 'auxiliary') {
    const text = {translating:'正在翻译，原文已保留…',staging:'翻译完成，正在填入输入框…',staged:'译文已填入，再按 Enter 发送',committing:'正在提交，请勿重复发送…'}[pending.phase];
    if (text) return {target:pending.sourceElement || pending.element,text};
  }
  if (messageReplyRequest) return {target:messageReplyRequest.auxiliary || messageReplyRequest.native,text:'正在生成回复…'};
  return null;
}
function renderComposerStatus() {
  const content = composerStatusContent(), target = content?.target;
  if (stopped || inspectionOnly() || !target?.isConnected || !document.body) { clearComposerStatus(); return; }
  if (!presentationActive) return;
  if (!composerStatus) {
    composerStatus = document.createElement('div');
    composerStatus.setAttribute('data-free-composer-status', '');
    composerStatus.setAttribute('role', 'status');
    composerStatus.setAttribute('aria-live', 'polite');
    composerStatus.setAttribute('aria-atomic', 'true');
    composerStatus.style.cssText = 'position:fixed;z-index:99999;box-sizing:border-box;max-width:calc(100vw - 16px);padding:4px 10px;border:1px solid #b9d8cf;border-radius:6px;background:#f3faf7;color:#24584b;font:12px/20px sans-serif;pointer-events:none;user-select:none;';
    document.body.append(composerStatus);
    window.addEventListener('resize', positionComposerStatus);
    window.addEventListener('scroll', positionComposerStatus, true);
  }
  if (composerStatus.textContent !== content.text) composerStatus.textContent = content.text;
  if (composerStatusTarget !== target) {
    composerStatusObserver?.disconnect(); composerStatusObserver = null;
    composerStatusTarget = target;
    if (typeof ResizeObserver !== 'undefined') {
      composerStatusObserver = new ResizeObserver(positionComposerStatus);
      composerStatusObserver.observe(target);
    }
  }
  positionComposerStatus();
}
function messageReplyAllowed(element,record) {
  if(!incomingDisplayEnabled(record)||!record||record.ephemeral||record.self||!record.id||!adapter?.contextSelf&&!telegramAdapter()||!context.conversationId||!context.conversationKey)return false;
  if(telegramAdapter()&&telegramDirection(element)!=='other')return false;
  if(!record.sourceConversationId||record.sourceConversationId===context.conversationId)return true;
  if(!['whatsapp','whatsapp-pure'].includes(adapterName)||record.sourceKind!=='native-message')return false;
  // Only this native message's established aliases may bridge PN and LID.
  // A name, visible number or another row cannot authorize a reply destination.
  const metadata=whatsappMessageDirections.get(element.closest('[data-id]')?.getAttribute('data-id'));
  return !!metadata&&metadata.fromMe===false&&metadata.remoteId===record.sourceConversationId&&metadata.aliases.includes(record.sourceConversationId)&&metadata.aliases.includes(context.conversationId);
}
function validMessageReply(request){
  if(inspectionOnly()||stopped||!request||messageReplyRequest!==request||pending||activeCommit||request.generation!==generation||request.incomingGeneration!==incomingGeneration||request.href!==location.href||!currentIncomingMessage(request.anchor,request.record)||!messageReplyAllowed(request.anchor,request.record)||request.record.id!==request.id||request.record.text!==request.text||request.record.self||!request.native.isConnected||composer()!==request.native||readDraft(request.native)!==request.nativeText||request.key!==context.conversationKey||conversationKey()!==request.key)return false;
  return request.auxiliary===auxiliaryInput&&(!request.auxiliary||request.auxiliary.isConnected&&readDraft(request.auxiliary)===request.auxiliaryText);
}
async function requestMessageReply(event,element,record,button){
  if(!event.isTrusted||inspectionOnly()||!incomingDisplayEnabled(record))return;event.preventDefault();event.stopImmediatePropagation();
  if(messageReplyRequest||pending||activeCommit){runtimeReason='请先完成当前生成或发送确认，再生成智能回复';status();return;}
  refreshContext();const native=composer();if(!native||!visible(native)||!record.id||record.self||messages.get(element)!==record||record.generation!==incomingGeneration){runtimeReason='当前消息或输入框尚未可靠识别，未生成智能回复';status();return;}
  const request={replyId:crypto.randomUUID(),anchor:element,record,id:record.id,text:record.text,key:context.conversationKey,generation,incomingGeneration,href:location.href,native,nativeText:readDraft(native),auxiliary:auxiliaryInput,auxiliaryText:auxiliaryInput?readDraft(auxiliaryInput):'',focusTarget:document.activeElement};
  messageReplyRequest=request;renderComposerStatus();button.setAttribute('aria-busy','true');button.setAttribute('aria-disabled','true');runtimeReason='正在生成智能回复...';status();
  try{
    if(!validMessageReply(request))throw new Error('消息、草稿或聊天对象已变化，请重新生成');
    const result=await ipcRenderer.invoke('free:chat:smart-reply',{...localCapabilityPayload(),replyId:request.replyId});
    if(messageReplyRequest!==request)return;
    if(result?.filled)runtimeReason='智能回复成功，已填入输入框内，请核对后自行发送';
    else if(result?.generated)runtimeReason='回复已生成但未填入，原草稿已保留；可在智能回复的“上次结果”中查看。'+(result.reason||'');
    else throw new Error(result?.reason||'智能回复未完成，草稿已保留');
  }
  catch(error){if(messageReplyRequest===request)runtimeReason=`生成回复失败，可点击按钮再次生成：${String(error.message||'服务未完成').slice(0,300)}`;}
  finally{if(messageReplyRequest===request){messageReplyRequest=null;clearComposerStatus();}button.setAttribute('aria-busy','false');button.setAttribute('aria-disabled','false');status();}
}
async function fillMessageReply(replyId,text,commandId){
  const request=messageReplyRequest;if(!request||request.replyId!==replyId||!validMessageReply(request))throw new Error('消息、草稿或聊天对象已变化，未填入智能回复');
  if(typeof text!=='string'||!text.trim()||text.length>12000)throw new Error('智能回复文本无效或超过12000字符');
  if(!document.hasFocus()||document.activeElement!==request.focusTarget)throw new Error('输入焦点已变化，回复已生成但未自动填入');
  if(request.auxiliary){if(request.auxiliary.disabled)throw new Error('原文辅助输入当前不可用，未填入智能回复');request.auxiliary.value=text;request.auxiliary.dispatchEvent(new Event('input',{bubbles:true}));request.auxiliary.focus();}
  else await writeDraft(request.native,text,commandId);
}
function readDiagnostics(expectedToken) {
  const href = location.href, revision = generation, element = composer(), snapshot = detectContext();
  if (stopped || expectedToken !== pageToken) throw new Error('页面已更新，请重新采集诊断');
  const count = value => Math.min(100000, Math.max(0, Math.round(value)));
  const result = {
    adapter: adapter ? adapterName : adapterName ? 'unsupported' : '', supported: !!adapter,
    canRead: !!adapter && !!find(adapter.readRoot || adapter.incoming), canCompose: !!element,
    conversationType: snapshot.conversationType, hasStableConversation: !!snapshot.conversationKey,
    translatedCount: count([...messages.values()].filter(value => value.result && value.node?.isConnected).length),
    pendingCount: count([...messages.values()].filter(value => value.state === 'queued' || value.state === 'loading').length + (pending ? 1 : 0) + (activeCommit ? 1 : 0)),
    events: diagnosticEvents.map(event => ({ ...event }))
  };
  const current = detectContext();
  if (stopped || href !== location.href || revision !== generation || composer() !== element || current.conversationKey !== snapshot.conversationKey || current.conversationType !== snapshot.conversationType) throw new Error('页面状态已变化，请重新采集诊断');
  return result;
}
function rememberCommit(draftId, value) {
  completedCommits.set(draftId, value);
  if (completedCommits.size > 100) completedCommits.delete(completedCommits.keys().next().value);
}
function invalidate(reason) {
  if (!pending) return;
  const record = pending, draftId = record.draftId;
  pending = null;
  recordDiagnostic('cancel', 'cancelled');
  rememberCommit(draftId, { submitted: false, cancelled: true, ...(['staged','committing'].includes(record.phase) && typeof record.originalSnapshot === 'string' ? { record, text: record.snapshot, restoreSnapshot: record.stagedNative?record.snapshot:record.originalSnapshot } : {}) });
  send('free:chat:draft-invalidated', { draftId, reason });
  status();
}
function validPending(record) {
  return !inspectionOnly() && record && record.generation === generation && record.href === location.href && record.element.isConnected && composer() === record.element && (record.sendScope === undefined || record.sendScope === textSendScope(record.element)) && (record.composerRevision === undefined || record.composerRevision === composerRevision) && readDraft(record.element) === record.snapshot && (!record.sourceElement || record.sourceElement.isConnected && readDraft(record.sourceElement) === record.sourceSnapshot) && conversationKey(record.element) === record.conversationKey;
}
function checkPending() { if (!inspectionOnly() && pending && !editing && !validPending(pending)) invalidate('页面、会话或草稿已变化'); }
function textSendScope(element) {
  if(!whatsAppSendPage()||!element)return null;
  const footer=element.closest?.('#main footer');
  if(footer)return footer;
  if(!element.isContentEditable||!element.matches?.(waAlternateComposer))return null;
  const chat=element.closest('#main');
  if(!chat)return null;
  const footers=[...chat.querySelectorAll('footer')].filter(visible);
  const editors=[...chat.querySelectorAll('footer [contenteditable], '+waAlternateComposer)].filter(node=>node.isContentEditable&&visible(node));
  return footers.length===1&&editors.length===1&&editors[0]===element?footers[0]:null;
}
function resolveSend(element = composer()) {
  let match;
  if (['whatsapp','whatsapp-pure'].includes(adapterName)) {
    const scope=textSendScope(element);
    if(!scope)return null;
    const buttons=[...new Set([...scope.querySelectorAll(adapter.send)].filter(visible).map(node=>node.matches('button, [role="button"], input[type="submit"]')?node:node.closest('button, [role="button"]')).filter(button=>visible(button)&&!button.disabled&&button.getAttribute('aria-disabled')!=='true'))];
    return buttons.length===1?buttons[0]:null;
  } else if (adapterName === 'zoom') {
    const target = zoomEditor();
    const buttons = target ? [...target.panel.querySelectorAll(`[data-testid="${ZOOM_EDITORS[target.mode][1]}"]`)].filter(visible) : [];
    if (buttons.length !== 1) return null;
    match = buttons[0];
  } else if (adapterName === 'line-business') {
    const buttons = all(adapter.send).filter(visible);
    if (buttons.length !== 1 || !composer()) return null;
    match = buttons[0];
  } else match = adapter && find(adapter.send);
  if (!match) return null;
  const button = match.matches('button, [role="button"], input[type="submit"]') ? match : match.closest('button, [role="button"]');
  return visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true' ? button : null;
}
function blockedSend(code, reason) {
  runtimeReason = `本次未发送：${reason}`;
  send('free:chat:blocked-send', { pageToken, code, conversationId: context.conversationId, conversationKey: context.conversationKey });
  status();
}
function clearDoubleInputLayout() {
  if (!auxiliaryLayoutStyle && !auxiliaryResizeObserver && !auxiliaryLayoutFooter) return;
  auxiliaryResizeObserver?.disconnect(); auxiliaryResizeObserver = null;
  auxiliaryLayoutStyle?.remove(); auxiliaryLayoutStyle = null; auxiliaryLayoutFooter = null;
  document.documentElement.removeAttribute('data-free-double-input');
  document.documentElement.style.removeProperty('--free-double-input-height');
  document.documentElement.style.removeProperty('--free-double-input-footer-bottom');
}
function mountDoubleInput(element) {
  // Free mounts this bar inside the chat layout (WA #main, TG K chatInput,
  // TG Z MessageList's parent), rather than over the contact list on body.
  const supported = nativeStagedPlatform();
  const footer = adapterName === 'telegram-z' ? element?.closest('.middle-column-footer') : null;
  const messageScope = footer?.closest('.messages-layout') || footer?.parentElement;
  const messageLists = messageScope ? [...messageScope.querySelectorAll('.MessageList')].filter(visible) : [];
  const target = ['whatsapp', 'whatsapp-pure'].includes(adapterName) ? element?.closest('#main')
    : adapterName === 'telegram-k' ? element?.closest('.chat-input')
    : adapterName === 'telegram-z' ? messageLists.length === 1 ? messageLists[0].parentElement : null : document.body;
  if (!target) { auxiliary.hidden = true; auxiliary.style.display = 'none'; clearDoubleInputLayout(); return; }
  auxiliary.hidden = false; auxiliary.style.display = 'block';
  auxiliary.style.position = supported ? 'relative' : 'fixed';
  auxiliary.style.width = supported ? '100%' : 'min(520px,calc(100vw - 24px))';
  auxiliary.style.left = supported ? 'auto' : '12px';
  auxiliary.style.bottom = supported ? 'auto' : '12px';
  if (auxiliary.parentElement !== target) target.append(auxiliary);
  if (!supported) { clearDoubleInputLayout(); return; }
  if (!auxiliaryLayoutStyle) {
    auxiliaryLayoutStyle = document.createElement('style');
    auxiliaryLayoutStyle.textContent = 'html[data-free-double-input="telegram-k"] .chat-input:has(>[data-free-draft-controls]){flex-wrap:wrap!important}html[data-free-double-input="telegram-k"] .bubbles-inner{padding-bottom:var(--free-double-input-height,0px)!important}html[data-free-double-input="telegram-z"] .middle-column-footer{bottom:calc(var(--free-double-input-footer-bottom,0px) + var(--free-double-input-height,0px))!important}';
    document.head.append(auxiliaryLayoutStyle);
  }
  if (footer !== auxiliaryLayoutFooter) {
    document.documentElement.removeAttribute('data-free-double-input');
    const bottom = footer ? getComputedStyle(footer).bottom : '0px';
    document.documentElement.style.setProperty('--free-double-input-footer-bottom', bottom === 'auto' ? '0px' : bottom);
    auxiliaryLayoutFooter = footer;
  }
  document.documentElement.setAttribute('data-free-double-input', adapterName);
  if (!auxiliaryResizeObserver && typeof ResizeObserver !== 'undefined') {
    const bar = auxiliary;
    auxiliaryResizeObserver = new ResizeObserver(() => {
      if(auxiliary===bar)updateDoubleInputHeight();
    });
    auxiliaryResizeObserver.observe(auxiliary);
  }
}
function updateDoubleInputHeight() {
  if(!presentationActive||!auxiliary?.isConnected)return;
  const height=`${Math.ceil(auxiliary.getBoundingClientRect().height)}px`;
  if(document.documentElement.style.getPropertyValue('--free-double-input-height')!==height)document.documentElement.style.setProperty('--free-double-input-height',height);
}
function renderDoubleInput() {
  if (inspectionOnly() || !config.settings?.doubleInput || !adapter) { clearDoubleInputLayout(); auxiliary?.remove(); auxiliary = auxiliaryInput = auxiliaryHint = null; return; }
  if (!presentationActive) return;
  if (!auxiliary) {
    auxiliary = document.createElement('section'); auxiliary.setAttribute('data-free-draft-controls', '');
    auxiliary.style.cssText = 'z-index:9;order:99;flex:0 0 auto;box-sizing:border-box;min-width:0;padding:6px 10px;border-top:1px solid #82928f;background:#fff;color:#17352e;font:13px/1.4 sans-serif;';
    const label = document.createElement('label'); label.textContent = '原文辅助输入（回车翻译，再次回车发送；Ctrl+Enter 换行）';
    auxiliaryInput = document.createElement('textarea'); auxiliaryInput.setAttribute('aria-label', '原文辅助输入');
    auxiliaryInput.placeholder = '在此输入原文，按 Enter 翻译，再次 Enter 发送';
    auxiliaryInput.style.cssText = 'display:block;box-sizing:border-box;width:100%;height:80px;min-height:80px;min-width:0;max-height:180px;resize:vertical;margin:4px 0;padding:8px;border:1px solid #93aca5;border-radius:6px;font:inherit;color:inherit;background:#fff;';
    auxiliaryHint = document.createElement('small');
    auxiliaryHint.setAttribute('role', 'status');
    auxiliaryHint.style.cssText = 'display:block;font-size:12px;line-height:1.4;';
    label.append(auxiliaryInput); auxiliary.append(label, auxiliaryHint);
  }
  const element = composer(); mountDoubleInput(element);
  const reason = !element ? '原网页输入框不可用，辅助输入已暂停' : !outgoingTranslationEnabled() ? incomingGroupEnabled()?'请开启自动翻译后使用辅助输入':'群组/频道翻译已关闭，辅助输入已暂停' : translationPauseReason();
  if (auxiliaryInput.disabled !== !!reason) auxiliaryInput.disabled = !!reason;
  const phase = pending?.inputMode === 'auxiliary' ? pending.phase : '';
  const hint = reason || runtimeReason || (phase === 'translating' ? '正在翻译，请稍候；原文已保留。' : phase === 'staging' ? '翻译完成，正在填入网页草稿，请稍候。' : phase === 'staged' ? '译文已填入网页草稿，再次回车发送；修改原文会重新翻译。' : phase === 'committing' ? '正在提交，请勿重复发送。' : '第一次回车翻译并填入网页草稿，再次回车才发送；翻译失败保留原文。');
  if (auxiliaryHint.textContent !== hint) auxiliaryHint.textContent = hint;
}
let lastPageState='';
let pairingObservation=null;
function publishPageState() {
  if(stopped||!pageToken||!metadataAllowed())return;
  const visible=element=>{try{return !!element?.isConnected&&element.getClientRects().length>0&&getComputedStyle(element).visibility!=='hidden';}catch{return false;}};
  let pageReady=false,pageReadySource='';
  const connection=typeof navigator==='object'&&navigator.onLine===false?{state:'offline',source:'browser-network'}:{state:'unknown',source:'browser-network'};
  if(['whatsapp','whatsapp-pure'].includes(adapterName)){
    pageReady=visible(find('#pane-side'));if(pageReady)pageReadySource='application-ui';
    const pairing=!pageReady&&connection.state!=='offline'&&visible(find('[data-testid="qrcode"], [data-ref] canvas'));
    if(!pairing||document.readyState!=='complete')pairingObservation=null;
    if(pairing){
      const now=performance.now();
      if(document.readyState==='complete'){
        // A suspended renderer did not observe the page during the gap.
        if(!pairingObservation||now-pairingObservation.lastSeen>2500)pairingObservation={since:now,lastSeen:now};
        pairingObservation.lastSeen=now;
      }
      connection.state=pairingObservation&&now-pairingObservation.since>=2000?'login-required':'pairing-observed';
      connection.source='platform-ui';
    }
  }else if(adapter&&visible(find(adapter.readRoot||adapter.incoming))&&visible(composer())){
    pageReady=true;pageReadySource=adapterName==='demo'?'local-demo':'chat-adapter';
  }
  const payload={pageToken,pageReady,pageReadySource,connection};
  const signature=JSON.stringify(payload);if(signature===lastPageState)return;lastPageState=signature;
  send('free:chat:page-state',payload);
}
function status() {
  renderComposerStatus();
  if (statusTimer || stopped) return;
  statusTimer = setTimeout(() => {
    statusTimer = null;
    publishPageState();
    const canRead = !!adapter && !!find(adapter.readRoot || adapter.incoming);
    const canCompose = !!composer();
    const translatedCount = [...messages.values()].filter(value => value.result && value.node?.isConnected).length;
    const pendingCount = [...messages.values()].filter(value => value.state === 'queued' || value.state === 'loading').length + (pending ? 1 : 0);
    const nativeReads=['whatsapp','whatsapp-pure'].includes(adapterName)&&[...whatsappMessageDirections.values()].some(value=>value.nativeMessageId);
    const pauseReason=nativeReads&&(context.reason||config.conversationKey!==undefined&&config.conversationKey!==context.conversationKey)?'发送前翻译待确认，已识别消息按各自配置处理':translationPauseReason();
    const reason = configError || runtimeReason || (!adapter ? '此平台尚无文本聊天适配器' : !canRead && !canCompose ? '尚未识别聊天区域，请打开会话或检查页面选择器' : pauseReason || (config.translation?.incoming ? whatsappIncomingStatusReason() : '') || (!config.serviceReady ? '请先配置可用的翻译服务' : !canCompose ? '尚未找到可用的文本输入框' : ''));
    const payload = { ...context, supported: !!adapter, adapter: adapterName, canRead, canCompose, reason: reason || googleCapabilityReason() || lineZoomCapabilityReason(), translatedCount, pendingCount };
    const serialized = JSON.stringify(payload);
    if (serialized !== lastStatus || Date.now() - lastStatusAt > 10000) {
      lastStatus = serialized; lastStatusAt = Date.now(); send('free:chat:status', payload);
    }
  }, Math.max(80, 300 - (Date.now() - lastStatusAt)));
}
function styleTranslation(node) {
  // Free's common.css .hg-translate; scoped inline to avoid modifying WhatsApp CSS.
  node.style.cssText = 'display:block;margin-top:8px;line-height:1.4;';
  node.style.fontSize = `${Math.max(10, Math.min(36, Number(config.translation?.fontSize) || 14))}px`;
  node.style.color = /^#[\da-f]{3,8}$/i.test(config.translation?.fontColor || '') ? config.translation.fontColor : '#218b80';
  node.hidden = !translationsVisible; node.style.display = translationsVisible ? 'block' : 'none';
}
// `messages` is the current DOM binding index, not request ownership. The same
// operation survives a virtual-list remount; asynchronous completions belong to
// its request revision and page/config generation, never to the former element.
function incomingOperationIdentity(id,policy) {
  return id?JSON.stringify([policy.sourceConversationKey||context.conversationKey,id]):null;
}
function bindIncomingMessage(element,record,bodyRow) {
  if(record.element&&record.element!==element){record.node?.remove();record.node=null;record.renderState=null;messages.delete(record.element);}
  record.element=element;
  if(record.ephemeral)record.displayConversationKey=context.conversationKey;
  if(bodyRow)record.bodyRow=bodyRow;
  messages.set(element,record);
}
function discardIncomingMessage(element,record) {
  record.disposed=true;record.node?.remove();record.node=null;record.renderState=null;
  if(record.ephemeral){
    clearTimeout(record.expiryTimer);
    if(record.ephemeralRequestId)send('free:chat:cancel-ephemeral',{pageToken,ephemeralRequestId:record.ephemeralRequestId});
    delete record.ephemeralRequestId;
    if(translationMenu?.record===record)closeTranslationMenu();
    record.text='';record.result='';record.element=null;record.bodyRow=null;
    if(lastMessage===element&&!element.isConnected)lastMessage=null;
  }
  delete record.settledResult;
  if(messages.get(element)===record)messages.delete(element);
}
function scheduleIncomingExpiry(record) {
  if(!record.expiresAt)return;
  const expire=()=>{
    const remaining=record.expiresAt-Date.now();
    if(remaining<=0){discardIncomingMessage(record.element,record);return;}
    record.expiryTimer=setTimeout(expire,Math.min(remaining,0x7fffffff));
  };
  expire();
}
function transitionIncomingMessage(record,state,values={}) {
  Object.assign(record,values);record.state=state;
}
function queueIncomingRetry(record,actionSwitchType) {
  record.node?.remove();record.node=null;record.renderState=null;delete record.settledResult;
  transitionIncomingMessage(record,'queued',{result:'',failureReason:'',retry:true,actionSwitchType});
}
function beginIncomingRequest(record) {
  record.requestRevision=(record.requestRevision||0)+1;
  if(record.ephemeral)record.ephemeralRequestId=crypto.randomUUID();
  transitionIncomingMessage(record,'loading',{failureReason:''});
  return record.requestRevision;
}
function ownsIncomingRequest(record,revision) {
  if(stopped||record.disposed||record.generation!==incomingGeneration||record.requestRevision!==revision)return false;
  if(record.ephemeral){
    delete record.ephemeralRequestId;
    if(!currentIncomingMessage(record.element,record)){discardIncomingMessage(record.element,record);return false;}
  }
  return true;
}
function settleIncomingRequest(record,revision,result) {
  if(!ownsIncomingRequest(record,revision))return;
  if(!result||!['manual','received','old'].includes(result.manual)&&(typeof result.text!=='string'||!result.text.trim()||result.text.length>100000))throw new Error('翻译服务响应无效');
  // Store exactly one result on the operation until a verified display binding
  // returns. A successful manual retry must not become another paid request.
  transitionIncomingMessage(record,'settled',{settledResult:result});scheduleMessageScan([messageScanScope(record.element)||record.element]);
}
function failIncomingRequest(record,revision,error) {
  if(!ownsIncomingRequest(record,revision))return;
  transitionIncomingMessage(record,'failed',{failureReason:incomingFailureReason(error)});
  recordDiagnostic('incoming-error','translation-failed');scheduleMessageScan([messageScanScope(record.element)||record.element]);
}
const sameMessageSource=(left,right)=>['sourceKind','sourceConversationId','sourceConversationKey','sourceConversationType'].every(key=>(left?.[key]??'')===(right?.[key]??''));
function sameIncomingBody(record,id,text,policy,imageSignature) {
  return record?.id===id&&record.text===text&&(record.imageSignature||'')===imageSignature&&record.self===policy.self&&record.timestamp===policy.timestamp&&record.star===policy.star&&record.ephemeral===policy.ephemeral&&record.expiresAt===policy.expiresAt&&sameMessageSource(record,policy);
}
const INCOMING_OPERATION_LIMIT=300;
const INCOMING_CAPACITY_REASON='待恢复的翻译已达300条；请先处理已有失败消息或刷新账号，再重新操作';
function holdsIncomingOperation(record) {
  if(record.ephemeral)return false;
  return record.retry===true||(record.sourceKind==='native-message'||telegramAdapter()&&record.id&&Number.isSafeInteger(record.timestamp)&&record.timestamp>0)&&record.generation===incomingGeneration&&['queued','loading','settled','failed'].includes(record.state);
}
function retainIncomingOperation(element,record) {
  if(!holdsIncomingOperation(record)||!record.id||record.generation!==incomingGeneration||!['queued','loading','settled','failed'].includes(record.state))return false;
  if(telegramAdapter())return telegramMessageNumber(element)!==null&&messageId(element)===record.id;
  if(!['whatsapp','whatsapp-pure'].includes(adapterName))return false;
  const row=element.closest('[data-id]'),raw=row?.getAttribute('data-id');
  const metadata=whatsappStarredDirections.get(raw)||whatsappMessageDirections.get(raw);
  if(metadata&&(metadata.remoteId!==(record.sourceConversationId||context.conversationId)||metadata.fromMe!==record.self||Number.isFinite(metadata.timestamp)&&metadata.timestamp!==record.timestamp||metadata.star!==null&&metadata.star!==record.star))return false;
  // Called only for anchors absent from this scan. A still-connected old leaf
  // can have moved its complete caption/body to another leaf in the same row.
  return !!raw&&(!element.isConnected||row===record.bodyRow);
}
function incomingRetryCapacity(record) {
  if(holdsIncomingOperation(record)||[...messages.values()].filter(holdsIncomingOperation).length<INCOMING_OPERATION_LIMIT)return true;
  runtimeReason=INCOMING_CAPACITY_REASON;status();return false;
}
function incomingMessageMatches(element,record,current,{id,text,policy,body,imageSignature}) {
  const wa=['whatsapp','whatsapp-pure'].includes(adapterName);
  if(policy.unsupportedEphemeral||record.ephemeral!==policy.ephemeral||record.expiresAt!==policy.expiresAt||record.expiresAt<=Date.now())return false;
  if(record.ephemeral&&(record.displayConversationKey!==current.conversationKey||!visible(element)))return false;
  return record.generation===incomingGeneration&&messages.get(element)===record&&element.isConnected&&(record.sourceConversationId||current.conversationKey===lastConversation)&&id===record.id&&sameMessageSource(record,policy)&&text===record.text&&(!wa||body.element===element&&body.row===record.bodyRow)&&(!(wa||telegramAdapter())||policy.self===record.self&&policy.timestamp===record.timestamp&&policy.star===record.star)&&imageSignature===(record.imageSignature||'');
}
function currentIncomingMessage(element,record,rescan=true) {
  if(record.generation!==incomingGeneration||messages.get(element)!==record||!element.isConnected)return false;
  // Event/command callers always refresh authority and content. A former scan
  // snapshot cannot authorize a recycled row or changed conversation here.
  const current=detectContext(),policy=messagePolicy(element,false),wa=['whatsapp','whatsapp-pure'].includes(adapterName),body=wa?whatsappMessageContent(element):null,id=messageId(element);
  const matches=incomingMessageMatches(element,record,current,{id,policy,body,text:wa?body.text:messageText(element),imageSignature:messageImageSignature(element)});
  if(!matches&&rescan)scheduleScan();
  return matches;
}
function translationTextElement(node) {
  return (node?.nodeType===3?node.parentElement:node)?.closest?.('[data-free-translation] .hg-translate-res');
}
function selectedTranslationText(event) {
  // Input controls keep their own selection even when a previous DOM range
  // remains visible. Never replace their normal copy with a stale translation.
  if(['INPUT','TEXTAREA'].includes(event.target?.tagName)||['INPUT','TEXTAREA'].includes(document.activeElement?.tagName))return '';
  const selection=window.getSelection();
  if(!selection||selection.rangeCount!==1||selection.isCollapsed)return '';
  const range=selection.getRangeAt(0),text=translationTextElement(range.startContainer);
  return text?.isConnected&&text===translationTextElement(range.endContainer)?selection.toString():'';
}
function incomingFailureReason(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const status = message.match(/\bHTTP\s+(\d{3})\b/i)?.[1];
  if (status === '429') return '翻译服务限流（HTTP 429），请稍后点击重试';
  if (status === '401' || status === '403') return `翻译服务拒绝访问（HTTP ${status}），请检查服务设置或网络`;
  if (status) return `翻译服务返回 HTTP ${status}，请稍后点击重试`;
  if (/timeout|timed out|超时/i.test(message) || error?.name === 'TimeoutError') return '翻译请求超时，请检查网络后重试';
  if (/无法连接|fetch failed|failed to fetch|ERR_(?:NETWORK|CONNECTION|NAME_NOT_RESOLVED)/i.test(message)) return '无法连接翻译服务，请检查网络或代理';
  if (/翻译等待队列已满/.test(message)) return '翻译等待队列已满，请稍后点击重试';
  const storage = message.match(/\b(ENOSPC|EACCES|EPERM|EROFS|EEXIST|ENOENT)\b/)?.[1];
  if (storage) return `本地读写失败（${storage}），请检查磁盘空间或目录权限`;
  if (/配置翻译服务|配置翻译模型/.test(message)) return '翻译服务尚未配置完成，请检查设置';
  if (/页面|聊天对象|翻译配置|取消/.test(message)) return '页面或翻译设置已变化，请确认当前聊天后重试';
  if (/格式已变化|没有返回译文|响应无效|无效.*JSON|响应过大/.test(message)) return '翻译服务没有返回有效译文，请稍后重试或更换服务';
  return '翻译请求未完成，请点击重试';
}
function showTranslation(element, record) {
  if(!incomingDisplayEnabled(record)){record.node?.remove();record.node=null;record.renderState=null;return;}
  const state={state:record.state,result:record.result,manual:record.manual,provider:record.provider,failureReason:record.failureReason,reply:messageReplyAllowed(element,record)},previous=record.renderState;
  if(record.node?.isConnected&&previous?.state===state.state&&previous.result===state.result&&previous.manual===state.manual&&previous.provider===state.provider&&previous.failureReason===state.failureReason&&previous.reply===state.reply)return;
  record.node?.remove();
  const node=document.createElement('div');node.className='hg-translate';
  node.setAttribute('data-free-translation','');node.setAttribute('role','status');
  const line=document.createElement('div');line.style.cssText='display:flex;width:100%;align-items:center;margin-bottom:5px;opacity:.6;';
  const edge=()=>{const span=document.createElement('span');span.style.cssText='flex:1;border-top:1px dashed currentColor;';return span;};
  const title=document.createElement('span');title.textContent=' ';title.style.cssText='margin:0 2px;font-size:12px;line-height:12px;font-weight:400;';
  line.append(edge(),title,edge());node.append(line);
  const manual=(event,type)=>{
    if(inspectionOnly()||!incomingDisplayEnabled(record))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(!event.isTrusted||record.historyUnknown&&!telegramAdapter()||record.state==='loading'||record.state==='queued'||!currentIncomingMessage(element,record)||!incomingAllowed(record)||!incomingRetryCapacity(record))return;
    closeTranslationMenu();queueIncomingRetry(record,type);pump();
  };
  const button=(label,handler)=>{const b=document.createElement('button');b.type='button';b.textContent=guestButtonText(label);b.className='hg-translate-btn';b.style.cssText='font:inherit;margin-left:8px;user-select:none;display:inline-block;color:#333;background:#fff;padding:4px 10px;border:0;border-radius:4px;cursor:pointer;';b.addEventListener('click',handler);return b;};
  if(state.result) {
    const text=document.createElement('span');text.className='hg-translate-res';text.textContent=state.result;text.style.cssText='word-break:break-all;white-space:pre-wrap;user-select:text;cursor:text;';node.append(text);
    if(adapterName==='line-business')appendLineTranslation(text,state.result,element);
    const aiTranslation=['openai','gemini'].includes(record.provider);
    const refresh=button(aiTranslation?'刷新':'',event=>manual(event));refresh.setAttribute('aria-label','重新翻译');
    refresh.className=aiTranslation?'lw-translate-refresh-more':'hg-translate-refresh';
    refresh.style.cssText=aiTranslation?'display:inline-block;margin-left:10px;padding:0 40px 0 10px;line-height:26px;text-align:center;background:#f2f2f2;font-size:12px;border:0;border-radius:4px;color:#666;cursor:pointer;position:relative;':`margin-left:5px;user-select:none;display:inline-block;width:24px;height:24px;vertical-align:middle;background:#0000008c url("${TRANSLATION_REFRESH_ICON}") center/80% no-repeat;border:0;border-radius:100%;cursor:pointer;`;
    node.append(refresh);
    if(aiTranslation) {
      const toggle=document.createElement('span');toggle.className='lw-more-type';toggle.textContent='\u23f7';toggle.title='更多翻译方式';toggle.setAttribute('role','button');toggle.tabIndex=0;toggle.style.cssText='font-size:14px;width:30px;position:absolute;right:0;top:0;';
      const divider=document.createElement('span');divider.style.cssText='position:absolute;left:0;top:0;bottom:0;width:1px;background:linear-gradient(to bottom,transparent,#ccc,transparent);';toggle.append(divider);
      toggle.addEventListener('click',event=>{
        if(inspectionOnly()||!incomingDisplayEnabled(record))return;
        event.preventDefault();event.stopImmediatePropagation();if(!event.isTrusted)return;closeTranslationMenu();
        const menu=document.createElement('div');menu.className='custom-context-menu';menu.setAttribute('data-free-translation','');menu.setAttribute('role','menu');menu.style.cssText='position:fixed;pointer-events:auto;background:#fff;border:1px solid #ccc;box-shadow:0 2px 5px #0003;z-index:100000;overflow:hidden;border-radius:8px;padding:8px 0;margin:0;font-family:Arial,sans-serif;color:#000;';menu.style.left=`${event.clientX}px`;menu.style.top=`${event.clientY}px`;
        for(const [label,type]of [[guestButtonLocale==='en-US'?'Retranslate using AI':'使用 AI 重新翻译','gpt'],['使用谷歌重新翻译','google']]){const item=button(label,event=>manual(event,type));item.className='custom-menu-item';item.setAttribute('role','menuitem');item.style.cssText='padding:7px 15px;font:14px Arial,sans-serif;color:#000;background:#fff;border:0;cursor:pointer;display:flex;width:100%;justify-content:space-between;align-items:center;';item.addEventListener('mouseenter',()=>item.style.background='#f0f0f0');item.addEventListener('mouseleave',()=>item.style.background='#fff');menu.append(item);}
        menu.addEventListener('mousedown',event=>event.preventDefault());document.body.append(menu);const bounds=menu.getBoundingClientRect();if(bounds.bottom>innerHeight)menu.style.top=`${Math.max(0,innerHeight-bounds.height-5)}px`;if(bounds.right>innerWidth)menu.style.left=`${Math.max(0,innerWidth-bounds.width-5)}px`;
        const outside=click=>{if(!menu.contains(click.target))closeTranslationMenu();};translationMenu={node:menu,outside,record};document.addEventListener('click',outside);
      });refresh.append(toggle);
    }
    if(state.reply){const reply=button('智能回复',event=>requestMessageReply(event,element,record,reply));reply.className='lw-auto-reply-btn';reply.title='使用当前会话最近最多10条原文，按我方语言生成回复';reply.style.cssText='display:inline-block;margin-left:10px;padding:0 10px;line-height:26px;text-align:center;background:#f2f2f2;font-size:12px;border:0;border-radius:4px;color:#666;cursor:pointer;';for(const type of ['pointerdown','mousedown'])reply.addEventListener(type,event=>{if(event.button===0){event.preventDefault();event.stopPropagation();}});for(const type of ['keydown','keypress','keyup'])reply.addEventListener(type,event=>event.stopPropagation());node.append(reply);}
  } else if (record.historyUnknown) {
    const note = document.createElement('span'); note.textContent = lineZoomAdapter() ? '消息来源或时间未识别，已暂停此条翻译' : '消息时间未识别，已暂停此条翻译'; node.append(note);
    if(telegramAdapter()&&record.id&&telegramMessageNumber(element)!==null){const control=button(record.state==='failed'?'翻译失败，点击重试':'手动翻译',event=>manual(event));if(record.state==='failed')control.style.color='red';node.append(control);}
  } else {
    if(record.manual==='capacity'&&record.state==='manual'){
      const note=document.createElement('span');note.textContent='待恢复的翻译已达300条，请先处理已有失败消息。';node.append(note);
    }
    const failed=record.state==='failed',control=button(failed?'翻译失败，点击重试':record.state==='same'?'点击翻译':'手动翻译',event=>manual(event));
    if(failed)control.style.color='red';
    control.classList.add(failed?'hg-translate-error':record.manual==='old'?'hg-old-history-btn':record.manual==='received'?'hg-munual-receive-btn':'hg-manual-trans-btn');node.append(control);
  }
  if(record.state==='failed'&&record.failureReason){
    const reason=document.createElement('div');reason.className='hg-translate-error-detail';reason.textContent=record.failureReason;reason.style.cssText='font-size:12px;line-height:1.5;color:#b42318;margin-top:4px;white-space:normal;';node.append(reason);node.title=record.failureReason;
  }
  node.setAttribute('aria-label',state.result?'消息译文':record.historyUnknown?lineZoomAdapter()?'消息来源或时间未知，翻译已暂停':'消息时间未知，翻译已暂停':record.state==='failed'?'消息翻译失败':'手动翻译');
  styleTranslation(node);element.insertAdjacentElement('afterend',node);record.node=node;record.renderState=state;
}
function applyIncomingResult(element,record) {
  if(currentIncomingMessage(element,record))publishIncomingResult(element,record);
}
function publishIncomingResult(element,record) {
  if(!incomingAllowed(record)||whatsappIncomingPauseReason()&&!record.sourceConversationId)return;
  const result=record.settledResult;delete record.settledResult;
  if(['manual','received','old'].includes(result.manual)){transitionIncomingMessage(record,'manual',{manual:result.manual,failureReason:'',retry:false,actionSwitchType:undefined});showTranslation(element,record);return;}
  const same=!record.retry&&result.text.trim()===record.text;
  transitionIncomingMessage(record,same?'same':'done',{result:same?'':result.text,provider:result.provider||config.serviceProvider,manual:undefined,failureReason:'',retry:false,actionSwitchType:undefined});showTranslation(element,record);
}
function pump() {
  if (!adapter || inspectionOnly() || stopped) return;
  // When both normal IPC requests are parked behind Google's shared cooldown,
  // let the host see one live arrival from the displayed chat before older work.
  const reserveArrival = googleCoolingOrRecovering && presentationActive && config.serviceProvider === 'google';
  const limit = reserveArrival ? 3 : 2;
  if (activeTranslations >= limit) { status(); return; }
  // Prioritize waiting user actions and confirmed arrivals without replacing
  // either already-running request. Equal priorities retain scan order.
  const priority=record=>record.retry===true?0:record.newArrival===true?1:2;
  const queued=[...messages].filter(([,record])=>record.state==='queued').sort(([,left],[,right])=>priority(left)-priority(right));
  for (const [element, record] of queued) {
    if (activeTranslations >= limit) break;
    if (activeTranslations >= 2 && (record.newArrival !== true || record.isOld !== false || record.retry ||
        !context.conversationKey || (record.sourceConversationKey && record.sourceConversationKey !== context.conversationKey))) continue;
    if (record.state !== 'queued') continue;
    if(!incomingAllowed(record))continue;
    if(config.translation?.incoming!==true){transitionIncomingMessage(record,'manual',{manual:'received',retry:false,actionSwitchType:undefined});showTranslation(element,record);continue;}
    if((record.ephemeral||record.retry)&&!currentIncomingMessage(element,record,false)){
      if(record.ephemeral)discardIncomingMessage(element,record);
      continue;
    }
    const requestRevision=beginIncomingRequest(record);activeTranslations++;
    ipcRenderer.invoke('free:chat:translate', { pageToken,text:record.text,direction:record.self?'self':'incoming',timestamp:record.timestamp,star:record.star,isOld:record.isOld,newArrival:record.newArrival===true,retry:record.retry===true,...(record.ephemeral?{ephemeral:true,ephemeralRequestId:record.ephemeralRequestId}:{}),...(record.sourceConversationId?{sourceConversationId:record.sourceConversationId,sourceConversationKey:record.sourceConversationKey,sourceConversationType:record.sourceConversationType,...(record.sourceKind?{sourceKind:record.sourceKind}:{})}:{}),...(record.actionSwitchType?{actionSwitchType:record.actionSwitchType}:{}),conversationId:context.conversationId,conversationKey:context.conversationKey,conversationType:context.conversationType }).then(result => {
      settleIncomingRequest(record,requestRevision,result);
    }).catch(error => {
      failIncomingRequest(record,requestRevision,error);
    }).finally(() => {
      if(record.generation===incomingGeneration){
        activeTranslations=Math.max(0,activeTranslations-1);
      }
      pump();status();
    });
  }
  status();
}
function scan(incremental = false) {
  scanTimer = null;
  let full = !incremental || fullMessageScan;
  const scopes=[...dirtyMessageScopes],previousGeneration=generation;
  fullMessageScan=false;dirtyMessageScopes.clear();
  publishWhatsAppUnread();
  publishTelegramUnread();
  const snapshot=refreshContext();
  full=full||fullMessageScan||generation!==previousGeneration||baselineNeeded||!['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(adapterName);
  fullMessageScan=false;
  renderDoubleInput();
  renderComposerStatus();
  checkPending();
  if (adapter&&!config.settings?.readOnlyInspection) {
    if (modernWhatsApp()) synchronizeWhatsAppBaseline();
    if(full)scannedMessageElements=renderedMessages();
    else {
      // Retain only untouched physical anchors. Removed/recycled rows are read
      // again through their changed subtree; the window keeps its existing cap.
      const retained=scannedMessageElements.filter(element=>element.isConnected&&!scopes.some(scope=>scope===element||scope.contains(element)||element.contains(scope)));
      const added=scopes.filter(scope=>scope.isConnected).flatMap(scope=>renderedMessages(scope));
      scannedMessageElements=[...new Set([...retained,...added])].sort((left,right)=>left===right?0:left.compareDocumentPosition(right)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1).slice(-300);
    }
    let elements = scannedMessageElements;
    const wa=['whatsapp','whatsapp-pure'].includes(adapterName),contents=new Map();
    const changed = element => full||scopes.some(scope=>scope===element||scope.contains(element)||element.contains(scope));
    if(wa){
      const selected=new Map(),translatable=body=>body.text&&body.text.length<=12000&&!skipMessageTranslation(body.text);
      const existingRows=new Map([...messages.values()].filter(record=>record.bodyRow&&record.element?.isConnected).map(record=>[record.bodyRow,record]));
      const rows=new Map();
      for(const element of elements){const row=whatsappBodyRow(element);if(!rows.has(row))rows.set(row,element);}
      for(const [row,element] of rows){
        const existing=existingRows.get(row);
        // Cached text is not cached authority. Native sender/source loss must
        // still take the unavailable/held-operation path, never recreate a retry.
        const body=existing&&!changed(row)&&whatsappSender(existing.element)?{element:existing.element,row,text:existing.text}:whatsappMessageContent(element);
        if(!body.element)continue;
        const key=messageId(body.element)||body.row,previous=selected.get(key);
        if(!previous||!translatable(previous)&&translatable(body))selected.set(key,body);
      }
      for(const body of selected.values())contents.set(body.element,body);
      elements=[...contents.keys()];
    }
    const baseline = baselineNeeded;
    if (!modernWhatsApp() && baselineNeeded && (elements.length || find(adapter.readRoot))) {
      if(telegramAdapter()){telegramBaselineSecond=Math.floor(Date.now()/1000);refreshTelegramMessages(true);}
      elements.forEach(remember);
      lastMessage = elements.at(-1) || null; baselineNeeded = false;
      advanceTelegramFrontier();
    }
    const retained = new Set(elements),heldOperations=new Map();
    for (const [element, record] of messages) if (!retained.has(element)) {
      record.node?.remove();record.node=null;
      if(retainIncomingOperation(element,record))heldOperations.set(record.identity,{element,record});
      else discardIncomingMessage(element,record);
    }
    // Keep the original operations across temporary native/DOM loss. Sharing
    // the retry budget bounds retained rows without evicting a failure back
    // into an automatic request. Configuration/page generation changes clear it.
    let operationCount=[...messages.values()].filter(holdsIncomingOperation).length;
    const scannedIds = new Set();
    for (const element of wa?elements:outermostMessageElements(elements)) {
      const id = messageId(element);
      if (id && scannedIds.has(id)) continue;
      if (id) scannedIds.add(id);
      let previous = messages.get(element);
      const dirty=changed(wa?whatsappBodyRow(element):element),body=contents.get(element);
      const text=body?body.text:previous&&!dirty?previous.text:messageText(element),imageSignature=previous&&!dirty?previous.imageSignature||'':messageImageSignature(element);
      const currentPolicy=messagePolicy(element,false);
      if(currentPolicy.unsupportedEphemeral||currentPolicy.expiresAt<=Date.now()){
        if(previous)discardIncomingMessage(element,previous);
        continue;
      }
      const identity=incomingOperationIdentity(id,currentPolicy);
      // Native metadata may lag a virtual row remount. Keep its original
      // operation until source/time is known again; absence cannot retry it.
      if(telegramAdapter()&&currentPolicy.historyUnknown&&(previous&&holdsIncomingOperation(previous)||heldOperations.has(identity))){previous?.node?.remove();if(previous)previous.node=null;continue;}
      const whatsappArrival=modernWhatsApp()?whatsappMessageDirections.get(element.closest('[data-id]')?.getAttribute('data-id')):null;
      const whatsappArrivalEligible=!!whatsappArrival&&!whatsappIncomingPauseReason()&&whatsappIncomingBaseline?.eligible.has(whatsappArrival.nativeMessageId);
      if(!previous&&heldOperations.has(identity)){
        const held=heldOperations.get(identity);
        const matches=(!held.element.isConnected||wa&&held.record.bodyRow===body.row)&&(!wa||held.record.bodyRow===body.row||!held.record.bodyRow.isConnected)&&sameIncomingBody(held.record,id,text,currentPolicy,imageSignature);
        heldOperations.delete(identity);
        if(matches){previous=held.record;bindIncomingMessage(element,previous,body?.row);}
        else{if(holdsIncomingOperation(held.record))operationCount--;discardIncomingMessage(held.element,held.record);}
      }
      if (sameIncomingBody(previous,id,text,currentPolicy,imageSignature)&&(!wa||previous.bodyRow===body.row)) {
        // Dirty/full rows were just read against this scan's native metadata.
        // A clean row may have reused text, so its settlement still rereads it.
        // No reading survives this call or authorizes a later user action.
        const heldOperation=holdsIncomingOperation(previous);
        if(previous.state==='settled'){
          if(dirty){
            if(incomingMessageMatches(element,previous,snapshot,{id,text,policy:currentPolicy,body,imageSignature}))publishIncomingResult(element,previous);
          }else applyIncomingResult(element,previous);
        }
        if(heldOperation&&!holdsIncomingOperation(previous))operationCount--;
        if (['done','failed','manual','same'].includes(previous.state)&&(dirty||!previous.node?.isConnected)) showTranslation(element, previous);
        continue;
      }
      if(previous)discardIncomingMessage(element,previous);
      if(previous&&holdsIncomingOperation(previous))operationCount--;
      const isNew = modernWhatsApp()
        ? whatsappArrivalEligible && !observedMessageIds.has(id)
        : !(id ? observedMessageIds.has(id) : observedMessages.has(element)) && (telegramAdapter()
          ? telegramMessageNumber(element)!==null&&telegramBaselineSecond!==null&&currentPolicy.timestamp!==null&&(telegramIncomingFrontier!==null?telegramMessageNumber(element)>telegramIncomingFrontier&&currentPolicy.timestamp>=telegramBaselineSecond:currentPolicy.timestamp>telegramBaselineSecond)
          : !lastMessage || lastMessage.isConnected && !!(lastMessage.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
      // A loading/unknown modern list is not a trusted history baseline. Keep its
      // IDs eligible until the model frontier can classify them after loading.
      if (modernWhatsApp() && whatsappIncomingPauseReason()&&!currentPolicy.sourceConversationId) continue;
      const policy=messagePolicy(element,isNew);
      remember(element);

      if ((['whatsapp','whatsapp-pure'].includes(adapterName)||telegramAdapter()||googleAdapter()||lineZoomAdapter()||isNew||previous?.id===id||config.settings?.historyTranslation)&&incomingAllowed(policy)&&text&&text.length<=12000&&!skipMessageTranslation(text)) {
        const record = {id,identity:incomingOperationIdentity(id,policy),text,...(imageSignature?{imageSignature}:{}),...policy,newArrival:isNew,generation:incomingGeneration};
        transitionIncomingMessage(record,policy.historyUnknown?'unavailable':'queued');bindIncomingMessage(element,record,body?.row);
        if(record.expiresAt)scheduleIncomingExpiry(record);
        if(holdsIncomingOperation(record)){
          if(operationCount>=INCOMING_OPERATION_LIMIT)transitionIncomingMessage(record,'manual',{manual:'capacity'});
          else operationCount++;
        }
        if (policy.historyUnknown||record.manual==='capacity') showTranslation(element,record);
      }
    }
    if(runtimeReason===INCOMING_CAPACITY_REASON&&operationCount<INCOMING_OPERATION_LIMIT)runtimeReason='';
    lastMessage = elements.at(-1) || lastMessage;
    advanceTelegramFrontier();
    pump();
  }
  status();
}
function armMessageScan() { if (!scanTimer && !stopped) scanTimer = setTimeout(() => scan(true), 60); }
function scheduleScan() { fullMessageScan=true;armMessageScan(); }
function messageScanScope(node) {
  const element=node?.nodeType===1?node:node?.parentElement;
  if(!element)return null;
  if(['whatsapp','whatsapp-pure'].includes(adapterName))return element.closest('[data-id]')||element.closest('.message-in, .message-out');
  if(adapterName==='telegram-k')return element.closest('.bubble');
  if(adapterName==='telegram-z')return element.closest('[data-message-id]');
  return null;
}
function scheduleMessageScan(scopes) {
  if(scopes.some(scope=>!scope||scope.nodeType!==1)||!['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(adapterName))return scheduleScan();
  if(!fullMessageScan)for(const scope of scopes)dirtyMessageScopes.add(scope);
  if(dirtyMessageScopes.size>300){dirtyMessageScopes.clear();fullMessageScan=true;}
  armMessageScan();
}
function scheduleMutationScan(records) {
  const scopes=[];
  for(const record of records){
    if(!mutationNeedsScan(record))continue;
    const target=record.target.nodeType===1?record.target:record.target.parentElement,row=messageScanScope(target);
    if(row){scopes.push(row);continue;}
    // Sidebar text changes need fresh native identity, not a reread of every
    // message. Selection/visibility changes keep the full reconciliation path.
    if(['whatsapp','whatsapp-pure'].includes(adapterName)&&target?.closest('#pane-side')&&(record.type==='characterData'||record.type==='childList'&&[...record.addedNodes,...record.removedNodes].every(node=>node.nodeType===3)))continue;
    if(record.type==='childList'&&target?.closest(adapter?.readRoot)){
      const changed=[...record.addedNodes,...record.removedNodes].filter(node=>node.nodeType===1);
      const selector=adapterName==='telegram-k'?'.bubble':adapterName==='telegram-z'?'[data-message-id]':'.message-in, .message-out, [data-id]';
      if(changed.length&&changed.every(node=>node.matches(selector)||node.querySelector(selector))){scopes.push(...changed);continue;}
    }
    scheduleScan();return;
  }
  scheduleMessageScan(scopes);
}
const blocksChinese = text => config.translation?.prohibitChinese === true && /\p{Script=Han}/u.test(text);
const nativeStagedPlatform=()=>['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(adapterName);
const composingEditors=new WeakSet();
function holdForWhatsAppPolicy(event, source) {
  if(!awaitingWhatsAppPolicy)return false;
  event.preventDefault();event.stopImmediatePropagation();
  if(event.type==='keydown')suppressedEnter=source;
  blockedSend('context-loading','正在加载 WhatsApp 发送配置，草稿已保留，请稍后再发送');
  return true;
}
function currentSendPolicy(event, source) {
  refreshContext(); checkPending();
  if(config.conversationKey === undefined || config.conversationKey === context.conversationKey || source&&!/\p{Script=Han}/u.test(readDraft(source)))return true;
  event.preventDefault();event.stopImmediatePropagation();
  if(event.type==='keydown'&&event.key==='Enter')suppressedEnter=source;
  blockedSend(context.conversationKey?'context-loading':unidentifiedConversationCode(),context.conversationKey?'正在加载当前聊天对象配置，草稿已保留，请稍后再发送':context.reason||'当前聊天对象未可靠识别，草稿已保留');
  return false;
}
function eventComposer(event) {
  const candidates=all(adapter?.composer).filter(visible),path=event.composedPath();
  return candidates.find(element=>path.includes(element)) || (whatsAppSendPage()
    ? path.find(element=>element?.isContentEditable&&(element.closest('#main footer')||element.matches?.(waAlternateComposer))&&visible(element)) : null) || null;
}
// ATTACH is a separate native transaction even when WhatsApp places its caption
// inside #main footer. Read only the gesture's nodes and current chat collection;
// never let the ordinary text command replace or submit that media draft.
function readWhatsAppMediaPreviewInMainWorld(editorIndex,buttonIndex,peer) {
  const field=(value,key)=>{const receiver=value;for(let depth=0;value&&depth<8;depth++,value=Object.getPrototypeOf(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:typeof descriptor.get==='function'?Reflect.apply(descriptor.get,receiver,[]):undefined;}};
  const roots=[];
  if(editorIndex>=0)roots.push(document.querySelectorAll('[contenteditable]')[editorIndex]);
  if(buttonIndex>=0)roots.push(document.querySelectorAll('button,[role="button"]')[buttonIndex]);
  const visited=new Set();
  for(const root of roots)for(let node=root,depth=0;node&&depth<25;node=node.parentElement,depth++){
    const key=Object.getOwnPropertyNames(node).find(name=>name.startsWith('__reactFiber$'));
    for(let fiber=key&&field(node,key),count=0;fiber&&count<100&&!visited.has(fiber);fiber=field(fiber,'return'),count++){
      visited.add(fiber);const props=field(fiber,'memoizedProps');
      if(field(props,'theme')==='ATTACH'&&typeof field(props,'onSendMedia')==='function'&&typeof field(field(props,'mediaCollection'),'getModelsArray')==='function'&&field(props,'chat'))return true;
    }
  }
  try{
    const loader=window.require||window.importFn;
    if(typeof loader!=='function'||!peer)return false;
    const chats=field(Reflect.apply(loader,window,['WAWebCollections']),'Chat'),get=field(chats,'get');
    if(typeof get!=='function')return false;
    const chat=Reflect.apply(get,chats,[peer]),collection=field(chat,'attachMediaContents'),models=field(collection,'getModelsArray');
    const values=typeof models==='function'?Reflect.apply(models,collection,[]):null;
    return Array.isArray(values)&&values.length>0;
  }catch{return false;}
}
function whatsappMediaPreview(element,event) {
  if(!['whatsapp','whatsapp-pure'].includes(adapterName))return false;
  const target=event?.target?.closest?.('button,[role="button"]');
  try{return contextBridge.executeInMainWorld({func:readWhatsAppMediaPreviewInMainWorld,args:[element?all('[contenteditable]').indexOf(element):-1,target?all('button,[role="button"]').indexOf(target):-1,context.conversationId]})===true;}
  catch{return false;}
}
function composerForSendButton(button) {
  if(!['whatsapp','whatsapp-pure'].includes(adapterName))return composer();
  const scope=textSendScope(button);
  if(!scope)return composer();
  const candidates=all(adapter.composer).filter(element=>visible(element)&&textSendScope(element)===scope);
  if(!candidates.length){const fallback=composer();return fallback&&textSendScope(fallback)===scope?fallback:null;}
  return candidates.length===1?candidates[0]:candidates.find(element=>element===document.activeElement)||null;
}
// Read only on a send gesture. WA's own plugin uses its Enter preference and
// Lexical composition state, not KeyboardEvent.isComposing/keyCode alone.
function readWhatsAppSendStateInMainWorld(index) {
  const root=[...document.querySelectorAll('[contenteditable]')][index];
  if(!root)return null;
  const lexical=require('Lexical'),editor=lexical.getNearestEditorFromDOMNode(root);
  if(!editor||editor.getRootElement()!==root)return null;
  if(editor.isComposing())return {composing:true};
  const preference=require('WAWebChatPreferenceCollection');
  const model=(preference.default||preference).getDefault();
  if(typeof model.enterIsSend!=='boolean')return null;
  return {composing:false,enterIsSend:model.enterIsSend};
}
function readTelegramSendStateInMainWorld(peer) {
  if(location.origin!=='https://web.telegram.org'||!location.pathname.startsWith('/a/'))return null;
  const slot=Symbol.for('flyme.telegram.text-send.v1'),service=Object.getOwnPropertyDescriptor(window,Symbol.for('flyme.telegram.native.v1'))?.value;
  if(typeof service?.load!=='function')return null;
  let state=Object.getOwnPropertyDescriptor(window,slot)?.value;
  if(!state||state.service!==service){state={service,api:null,loading:false};Object.defineProperty(window,slot,{value:state,configurable:true});}
  if(!state.api&&!state.loading){state.loading=true;service.load().then(api=>{state.api=api;},()=>{}).finally(()=>{state.loading=false;});}
  const api=state.api;if(!api?.capabilities?.context)return null;
  const global=api.getGlobal(),list=api.getCurrentList(global),owner=global.users?.byId?.[global.currentUserId];
  const inputs=[...document.querySelectorAll('#editable-message-text[contenteditable="true"]')].filter(node=>node.isConnected&&node.getClientRects().length>0);
  if(global.auth?.state!=='authorizationStateReady'||owner?.id!==global.currentUserId||owner?.isSelf!==true||list?.chatId!==peer||inputs.length!==1)return null;
  const sendCombo=global.sharedState?.settings?.messageSendKeyCombo;
  return ['enter','ctrl-enter'].includes(sendCombo)?{sendCombo,expanded:inputs[0].hasAttribute('data-dropzone')}:null;
}
function nativeEnterIntent(event, source) {
  if(adapterName==='telegram-z'){
    if(event.shiftKey||event.isComposing||event.keyCode===229||composingEditors.has(source))return false;
    let native;try{native=contextBridge.executeInMainWorld({func:readTelegramSendStateInMainWorld,args:[context.conversationId]});}catch{}
    if(!native||!['enter','ctrl-enter'].includes(native.sendCombo)||typeof native.expanded!=='boolean')return null;
    return native.expanded||native.sendCombo==='ctrl-enter'?!!(event.ctrlKey||event.metaKey):true;
  }
  if(!whatsAppSendPage())return !event.shiftKey&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.isComposing&&event.keyCode!==229;
  let native;
  try{native=contextBridge.executeInMainWorld({func:readWhatsAppSendStateInMainWorld,args:[all('[contenteditable]').indexOf(source)]});}catch{ /* Native modules may still be loading; handled explicitly by the caller. */ }
  if(native?.composing===true)return false;
  if(native&&typeof native.composing==='boolean'&&typeof native.enterIsSend==='boolean'){
    if(native.composing)return false;
    return native.enterIsSend ? !event.ctrlKey&&!event.altKey&&!event.shiftKey : !!(event.ctrlKey||event.altKey||event.shiftKey||event.metaKey);
  }
  if(native?.composing!==false&&composingEditors.has(source))return false;
  return null;
}
const shouldIntercept = element => {
  if(inspectionOnly()||!element||!outgoingTranslationEnabled()&&!config.translation?.prohibitChinese)return false;
  const text=readDraft(element);if(!text.trim())return false;
  if(!outgoingTranslationEnabled())return blocksChinese(text);
  if(nativeStagedPlatform()&&element!==auxiliaryInput)return !!pending||!!activeCommit||/\p{Script=Han}/u.test(text);
  return true;
};
function prepare(event, element, source = element, sendButton = null) {
  if(inspectionOnly())return;
  if(holdForWhatsAppPolicy(event,source))return;
  if(whatsappMediaPreview(element,event)){invalidate('附件预览已打开，普通文字发送已暂停');return;}
  // A send command releases pending before awaiting native editing/submit.
  // Keep that in-flight commit as the lock: a second Enter must not create a
  // fresh prepare that makes the host invalidate the first submission.
  if(activeCommit){
    if(event.type==='keydown'&&event.key==='Enter')suppressedEnter=source;
    event.preventDefault();event.stopImmediatePropagation();
    runtimeReason=activeCommit.stageOnly?'正在填入译文，请稍候，草稿已保留':'正在提交，请勿重复发送，草稿已保留';
    status();return;
  }
  if(!currentSendPolicy(event,source))return;
  if(!source&&(outgoingTranslationEnabled()||config.translation?.prohibitChinese)){
    event.preventDefault();event.stopImmediatePropagation();blockedSend('composer-unavailable','原网页输入框不可用，草稿已保留');return;
  }
  if (!shouldIntercept(source)) return;
  recordDiagnostic('prepare');
  event.preventDefault(); event.stopImmediatePropagation();
  if(event.type==='keydown'&&event.key==='Enter')suppressedEnter=source;
  if(!outgoingTranslationEnabled()){blockedSend('chinese-prohibited','文本含汉字，已阻止发送；请修改内容或关闭“禁止发中文”');return;}
  if(pending?.stagedNative&&pending.phase==='staged'){if(sendButton)pending.sendButton=sendButton;commitStaged(event);return;}
  const text = readDraft(source);
  if (!element) { blockedSend('composer-unavailable', '原网页输入框不可用，草稿已保留'); return; }
  const pause = translationPauseReason();
  if (pause) { blockedSend(!context.conversationKey || context.conversationType === 'unknown' ? unidentifiedConversationCode() : config.conversationKey !== undefined && config.conversationKey !== context.conversationKey ? 'context-loading' : 'group-disabled', pause); return; }
  if (text.length > 12000) { invalidate('草稿超过长度限制'); blockedSend('draft-too-long', '草稿超过 12000 字符，请缩短后再翻译'); return; }
  runtimeReason = '';
  if (pending && validPending(pending)) return;
  const draftId = `${Date.now().toString(36)}-${++sequence}`;
  const inputMode = source === auxiliaryInput ? 'auxiliary' : 'native';
  const destination=detectContext(true);
  pending = { draftId, element, sendScope:textSendScope(element), sendButton, text, inputMode, stagedNative:inputMode==='native'&&nativeStagedPlatform(), phase: 'translating', snapshot: readDraft(element), sourceElement: source, sourceSnapshot: text, conversationKey: destination.conversationKey, href: location.href, generation, composerRevision };
  send('free:chat:prepare-send', { pageToken, draftId, text, inputMode, emotion:'正常',conversationId: context.conversationId, conversationKey: pending.conversationKey, conversationType: context.conversationType,...(destination.groupExpiryDisabled&&destination.conversationKey===context.conversationKey?{groupExpiryDisabled:true}:{}) });
  if (auxiliary?.isConnected) renderDoubleInput();
  status();
}
async function commitStaged(event) {
  event.preventDefault(); event.stopImmediatePropagation();
  const record = pending;
  if (!record || !(record.inputMode==='auxiliary'||record.stagedNative) || record.phase !== 'staged' || !validPending(record)) return;
  record.phase = 'committing'; renderDoubleInput(); renderComposerStatus();
  try {
    const result = await ipcRenderer.invoke('free:chat:commit-staged', { pageToken, draftId: record.draftId, conversationKey: record.conversationKey, ...(record.stagedNative?{text:record.snapshot}:{}) });
    if (!result?.ok) throw new Error('发送未完成，请检查网页聊天记录');
  } catch (error) {
    if (pending === record && validPending(record)) record.phase = 'staged';
    runtimeReason = error.message || '发送未完成，草稿已保留';
  }
  renderDoubleInput(); status();
}
function within(event, element) { return !!element && event.composedPath().includes(element); }
// A native insert can be queued after its host command has been cancelled.
// Stop that specific edit at its cancelable DOM boundary, before it can damage
// a newer draft. Human default input remains allowed, even with identical text.
for(const type of ['keydown','paste','cut','drop'])window.addEventListener(type,event=>{
  const edit=activeNativeEdit;if(!edit||!event.isTrusted)return;
  if(type==='keydown'&&(['Tab','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key)||(event.ctrlKey||event.metaKey)&&['a','A'].includes(event.key))&&(within(event,edit.element)||within(event,activeCommit?.record.sourceElement))){edit.userInputStarted=true;return;}
  if(type==='keydown'&&(event.ctrlKey||event.metaKey||event.altKey||!(event.key.length===1||['Backspace','Delete'].includes(event.key))))return;
  const intent={target:event.composedPath()[0]};edit.userInputIntent=intent;edit.userInputStarted=true;
  setTimeout(()=>{if(edit.userInputIntent===intent)edit.userInputIntent=null;},0);
},true);
window.addEventListener('compositionstart',event=>{const edit=activeNativeEdit;if(edit&&event.isTrusted)edit.userInputStarted=true;},true);
window.addEventListener('pointerdown',event=>{const edit=activeNativeEdit;if(edit&&event.isTrusted)edit.userInputStarted=true;},true);
function sameNativeSelection(element,range,expected) {
  if(!range||!element.contains(range.startContainer)||!element.contains(range.endContainer))return false;
  const edge=(node,offset,end)=>{
    while(node!==element&&(node.nodeType===3||node.nodeType===1&&node.isContentEditable&&node.childNodes.length>0)&&offset===(end?(node.nodeType===3?node.length:node.childNodes.length):0)){
      const child=node;node=node.parentNode;offset=[...node.childNodes].indexOf(child)+(end?1:0);
    }
    return {node,offset};
  };
  const start=edge(range.startContainer,range.startOffset,false),end=edge(range.endContainer,range.endOffset,true);
  const oldStart=edge(expected.startContainer,expected.startOffset,false),oldEnd=edge(expected.endContainer,expected.endOffset,true);
  if(start.node===oldStart.node&&start.offset===oldStart.offset&&end.node===oldEnd.node&&end.offset===oldEnd.offset)return true;
  // Lexical represents its one empty paragraph as a caret before the placeholder
  // BR. It contains no draft or embedded object that the replacement could miss.
  return range.collapsed&&emptyNativePlaceholder(element)&&element.firstElementChild.contains(range.startContainer);
}
window.addEventListener('beforeinput',event=>{
  const edit=activeNativeEdit;if(!edit||!event.isTrusted)return;
  const intent=edit.userInputIntent;edit.userInputIntent=null;
  const target=event.composedPath()[0];
  if(intent?.target===target)return;
  if(event.inputType!=='insertText'||event.data!==edit.text){edit.userInputStarted=true;return;}
  const selection=window.getSelection(),range=selection?.rangeCount===1?selection.getRangeAt(0):null;
  const selected=edit.selection instanceof Range?range&&(range.compareBoundaryPoints(0,edit.selection)===0&&range.compareBoundaryPoints(2,edit.selection)===0||sameNativeSelection(edit.element,range,edit.selection)):edit.element.selectionStart===edit.selection.start&&edit.element.selectionEnd===edit.selection.end&&edit.element.selectionDirection===edit.selection.direction;
  if(edit.userInputStarted||!edit.current()||target!==edit.element||edit.element.getRootNode().activeElement!==edit.element||!selected){
    edit.blocked=true;event.preventDefault();event.stopImmediatePropagation();
  }
},true);
window.addEventListener('keydown', event => {
  if(inspectionOnly())return;
  // Keys in our auxiliary editor must never reach the platform's global send shortcuts.
  if (event.isTrusted && within(event, auxiliaryInput)) {
    event.stopImmediatePropagation();
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.isComposing || event.keyCode === 229) return;
    if (event.repeat) { event.preventDefault(); return; }
    suppressedEnter = auxiliaryInput;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      auxiliaryInput.setRangeText('\n', auxiliaryInput.selectionStart, auxiliaryInput.selectionEnd, 'end');
      auxiliaryInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
      return;
    }
    checkPending();
    if (pending?.inputMode === 'auxiliary' && pending.phase === 'staged') { commitStaged(event); return; }
    prepare(event, composer(), auxiliaryInput); return;
  }
  if (!event.isTrusted || event.key !== 'Enter' || approved) return;
  const source = eventComposer(event);
  if (!source)return;
  if(awaitingWhatsAppPolicy){if(nativeEnterIntent(event,source)!==false)holdForWhatsAppPolicy(event,source);return;}
  if(whatsappMediaPreview(source,event)){invalidate('附件预览已打开，普通文字发送已暂停');return;}
  const intent=nativeEnterIntent(event,source);
  if(intent===null){
    if(!/\p{Script=Han}/u.test(readDraft(source))&&!(adapterName==='telegram-z'&&(pending||activeCommit))||!currentSendPolicy(event,source))return;
    if(outgoingTranslationEnabled()||config.translation?.prohibitChinese){
      event.preventDefault();event.stopImmediatePropagation();suppressedEnter=source;
      blockedSend('send-state-unavailable','无法确认网页回车发送设置，草稿已保留；请等待页面就绪或使用发送按钮');
    }
    return;
  }
  if (intent) {
    if(event.repeat&&shouldIntercept(source)){event.preventDefault();event.stopImmediatePropagation();suppressedEnter=source;return;}
    prepare(event, source, source);
  }
}, true);
for (const type of ['keypress', 'keyup']) window.addEventListener(type, event => {
  if(inspectionOnly())return;
  if (event.isTrusted && within(event, auxiliaryInput)) event.stopImmediatePropagation();
  if (event.isTrusted && event.key === 'Enter' && suppressedEnter) {
    if (within(event, suppressedEnter)) { event.preventDefault(); event.stopImmediatePropagation(); }
    if (type === 'keyup') suppressedEnter = null;
  }
}, true);
function telegramSilentSendButton(button,element) {
  const footer=element?.closest?.('.middle-column-footer');
  return adapterName==='telegram-z'&&footer&&visible(button)&&!button.disabled&&button.getAttribute('aria-disabled')!=='true'&&button.closest('.middle-column-footer')===footer&&button.closest('.CustomSendMenu_items .MenuItem')===button&&!!button.querySelector('.icon-mute');
}
window.addEventListener('click', event => {
  if(inspectionOnly())return;
  if (!event.isTrusted && !approved) return;
  if(adapterName==='telegram-z'){
    const element=composer(),silent=all('.middle-column-footer .CustomSendMenu_items .MenuItem').find(node=>within(event,node)&&telegramSilentSendButton(node,element));
    if(silent){if(approved?.button!==silent)prepare(event,element,element,silent);return;}
  }
  const button = all(awaitingWhatsAppPolicy?adapters.whatsapp.send:adapter?.send).find(node=>visible(node)&&within(event,node)) || (whatsAppSendPage()?event.composedPath().find(node=>node?.matches?.('button, [role="button"]')&&node.closest('#main footer')&&(/^(send|发送)$/i.test(node.getAttribute('aria-label')||'')||node.querySelector('[data-icon="send"], [data-icon="wds-ic-send-filled"]'))):null) || resolveSend();
  if (within(event, button)) { if (!approved || approved.button !== button) prepare(event, composerForSendButton(button)); }
  else if (pending && !within(event, pending.element) && !within(event, pending.sourceElement)) {
    const localTool=event.composedPath().some(node=>node?.closest?.('[data-free-translation], [data-free-contacts], [data-free-voice-ui]')||node?.matches?.('input[type="search"], [role="searchbox"]'));
    if(!localTool)invalidate('页面操作使原确认失效');
  }
}, true);
window.addEventListener('submit', event => {
  if(inspectionOnly())return;
  const element = composer(),sources=all(adapter?.composer).filter(node=>visible(node)&&node.closest('form')===event.target);
  if(element?.closest('form')===event.target&&!sources.includes(element))sources.push(element);
  if(whatsappMediaPreview(element,event)){invalidate('附件预览已打开，普通文字发送已暂停');return;}
  if(!approved&&sources.length){
    const source=sources.find(node=>/\p{Script=Han}/u.test(readDraft(node)))||sources[0];
    if(!currentSendPolicy(event,source))return;
    if(blocksChinese(readDraft(source))){event.preventDefault();event.stopImmediatePropagation();blockedSend('chinese-prohibited','文本含汉字，已阻止发送；请修改内容或关闭“禁止发中文”');return;}
  }
  // requestSubmit() can produce isTrusted=true without a user gesture. Only click/Enter creates intent.
  if (!approved && (pending || activeCommit) && sources.length) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);
window.addEventListener('input', event => {
  if(inspectionOnly())return;
  if(event.isTrusted&&!editing&&pending?.stagedNative&&pending.phase==='staged'&&within(event,pending.element)){
    const value=readDraft(pending.element),updated={...pending,snapshot:value,sourceSnapshot:value};
    if(value.trim()&&validPending(updated)){pending.snapshot=value;pending.sourceSnapshot=value;}
  }
  runtimeReason = ''; checkPending(); scheduleScan();
}, true);
window.addEventListener('compositionstart', event => { if(inspectionOnly())return;if (!editing&&pending&&(within(event,pending.element)||within(event,pending.sourceElement))&&!(pending.stagedNative&&pending.phase==='staged'&&within(event,pending.element))) invalidate('草稿正在输入'); }, true);
for(const type of ['compositionstart','compositionend'])window.addEventListener(type,event=>{
  if(inspectionOnly()||!event.isTrusted)return;
  const source=eventComposer(event);if(source){if(type==='compositionstart')composingEditors.add(source);else composingEditors.delete(source);}
},true);
window.addEventListener('popstate', () => { invalidate('页面已变化'); scheduleScan(); });
window.addEventListener('hashchange', () => { invalidate('会话已变化'); scheduleScan(); });

// Register after our own draft/confirmation guards, before the page's message
// handlers. Those only know the original body, not our injected translation.
// Preserve Chromium's selection/copy defaults and the existing native menu.
for(const type of ['pointerdown','mousedown','click','selectstart','contextmenu'])window.addEventListener(type,event=>{
  if(translationTextElement(event.target))event.stopImmediatePropagation();
},true);
window.addEventListener('copy',event=>{
  if(selectedTranslationText(event))event.stopImmediatePropagation();
},true);
window.addEventListener('keydown',event=>{
  const copyKey=(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='c'||event.ctrlKey&&event.key==='Insert';
  if(copyKey&&!event.altKey&&!event.shiftKey&&selectedTranslationText(event))event.stopImmediatePropagation();
},true);

async function writeDraft(element, text, commandId) {
  if(inspectionOnly())throw new Error('只读结构检查期间不修改草稿');
  if(whatsappMediaPreview(element))throw new Error('附件预览已打开，普通文字回填或发送已暂停');
  const revision = generation, href = location.href, key = conversationKey();
  if (stopped || !key || !element?.isConnected || composer() !== element) throw new Error('网页或聊天对象已变化，草稿未替换');
  const editorRevision = composerRevision, sendScope=textSendScope(element), snapshot=readDraft(element), commit=activeCommit, cancelled=commit?.cancelled;
  const staging=commit?.stageOnly&&text===commit.text&&pending===commit.record;
  const current=()=>!inspectionOnly()&&!stopped&&generation===revision&&location.href===href&&element.isConnected&&composer()===element&&textSendScope(element)===sendScope&&composerRevision===editorRevision&&conversationKey()===key&&readDraft(element)===snapshot&&(!commit||commit.cancelled===cancelled)&&(!staging||pending===commit.record&&validPending(commit.record))&&!whatsappMediaPreview(element);
  let nativeEdit=null;
  if (snapshot === text) return;
  if(activeNativeEdit)throw new Error('原生草稿编辑仍在处理中，请稍后重试');
  editing++;
  try {
    element.focus();
    if(!current())throw new Error('写入前网页、输入框或草稿已变化，草稿未替换');
    if (adapterName === 'line-business') {
      // The legacy editor is a Vue-backed textarea in a shadow root. Do not
      // fake acceptance with its DOM setter or expose Vue's setValue to guests.
      element.select();
      nativeEdit={element,text,selection:{start:element.selectionStart,end:element.selectionEnd,direction:element.selectionDirection},current,blocked:false,userInputIntent:null,userInputStarted:false};activeNativeEdit=nativeEdit;
      const result = await ipcRenderer.invoke('free:chat:insert-text', { commandId, pageToken, conversationKey: key, text });
      if(nativeEdit.blocked)throw new Error('原生回填前草稿、选择范围或聊天对象已变化，文本未写入');
      if (!result?.ok) throw new Error('LINE Business 原生草稿替换未确认，本次未发送');
      await new Promise(resolve => setTimeout(resolve,0));
    } else if ('value' in element) {
      const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: text });
      if (!element.dispatchEvent(before)) throw new Error('网页拒绝替换草稿');
      if(!current())throw new Error('写入前网页、输入框或草稿已变化，草稿未替换');
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text);
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const selection = window.getSelection(), range = document.createRange();
      range.selectNodeContents(element); selection.removeAllRanges(); selection.addRange(range);
      nativeEdit={element,text,selection:range.cloneRange(),current,blocked:false,userInputIntent:null,userInputStarted:false};activeNativeEdit=nativeEdit;
      // Native editing is authorized only inside this already active host command.
      // DOM execCommand and webFrame input paths were rejected by the real editor.
      const result = await ipcRenderer.invoke('free:chat:insert-text', { commandId, pageToken, conversationKey: key, text });
      if(nativeEdit?.blocked)throw new Error('原生回填前草稿、选择范围或聊天对象已变化，译文未写入');
      if (!result?.ok) throw new Error('原生草稿替换未确认，本次未发送');
    }
    if (stopped || generation !== revision || location.href !== href || !element.isConnected || composer() !== element || composerRevision !== editorRevision || conversationKey() !== key) throw new Error('替换期间网页、输入框或聊天对象已变化，本次未发送');
    if (readDraft(element) !== text) throw new Error('网页输入框未接受译文');
  } finally {if(activeNativeEdit===nativeEdit)activeNativeEdit=null;editing--;}
}
async function command(payload) {
  const commandId = payload?.commandId;
  if (typeof commandId !== 'string' || !commandId || commandId.length > 200) return;
  recordDiagnostic('command');
  if (payload.pageToken !== undefined && payload.pageToken !== pageToken) {
    recordDiagnostic('command', 'state-changed');
    send('free:chat:command-result', { commandId, ok: false, pageToken, conversationKey: context.conversationKey, error: '页面已更新，请重新操作' }); return;
  }
  if (payload.action === 'get-diagnostics') {
    let result;
    try { result = { commandId, ok: true, pageToken, conversationKey: context.conversationKey, diagnostics: readDiagnostics(payload.pageToken) }; }
    catch { recordDiagnostic('command', 'state-changed'); result = { commandId, ok: false, pageToken, conversationKey: context.conversationKey, error: '页面或诊断目标已变化，请重新采集' }; }
    send('free:chat:command-result', result); return;
  }
  if(inspectionOnly()) {
    send('free:chat:command-result',{commandId,ok:false,pageToken,conversationKey:context.conversationKey,error:'只读结构检查期间不读取正文、修改草稿或提交消息'});return;
  }
  // A context read has no send side effect. Re-read explicit retries so a cached response can
  // never cross an editor/context change; host commands still bind the result to their snapshot.
  if (payload.action === 'get-context') {
    let result;
    try { refreshContext(); result = { commandId, ok: true, ...readContext(payload.conversationKey,payload.replyId) }; }
    catch (error) { result = { commandId, ok: false, conversationKey: context.conversationKey, ...replyContextErrorFields(error) }; }
    result.pageToken = pageToken; send('free:chat:command-result', result); return;
  }
  if (completedCommands.has(commandId)) { const result = completedCommands.get(commandId); if (result) send('free:chat:command-result', result); return; }
  // Reserve IDs before awaiting so duplicate commands cannot trigger a second send.
  completedCommands.set(commandId, null);
  let result, commit = null;
  try {
    // Cache clearing belongs to this document, not its current recipient or
    // editor. Keep the page-token check above; do not inspect or alter drafts.
    if(!PAGE_TRANSLATION_ACTIONS.has(payload.action)){refreshContext();checkPending();}
    const priorCommit = activeCommit?.draftId === payload.draftId ? activeCommit : completedCommits.get(payload.draftId);
    if (payload.action === 'cancel' && priorCommit) {
      recordDiagnostic('cancel', priorCommit.submitted ? 'state-changed' : 'cancelled');
      if (priorCommit.submitted) {
        result = { commandId, ok: false, submitted: true, cancelled: false, error: '提交已触发，无法撤回，请检查网页聊天记录' };
      } else if (priorCommit.cancelled && !priorCommit.record) {
        // A locally invalidated confirmation has no in-flight edit to restore.
        // Acknowledge cancellation without touching the user's newer draft.
        result = { commandId, ok: true, cancelled: true, submitted: false };
      } else {
        priorCommit.cancelled = true;
        if (priorCommit.editPromise) {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('取消时原生编辑仍未完成，无法确认草稿恢复；请核对输入框')), 5000);
            Promise.resolve(priorCommit.editPromise).catch(() => {}).then(() => { clearTimeout(timer); resolve(); });
          });
        }
        const record = priorCommit.record, element = record?.element;
        if (stopped || generation !== record?.generation || !element?.isConnected || composer() !== element || record.composerRevision !== undefined && record.composerRevision !== composerRevision || location.href !== record.href || conversationKey() !== record.conversationKey) throw new Error('取消期间网页、输入框或聊天对象已变化，无法确认原草稿恢复；请核对输入框');
        if (readDraft(element) === priorCommit.text && (!pending || pending.draftId === priorCommit.draftId)) {
          try { await writeDraft(element, priorCommit.restoreSnapshot ?? record.snapshot, commandId); }
          catch (error) { result = { commandId, ok: false, cancelled: true, submitted: false, error: `提交已取消，但原草稿恢复失败：${error.message}` }; }
        }
        if (pending === record) pending = null;
        result ||= { commandId, ok: true, cancelled: true, submitted: false, restored: readDraft(element) === (priorCommit.restoreSnapshot ?? record.snapshot) };
      }
    }
    else if (['fill-draft','fill-smart-reply', 'show-translations', 'hide-translations', 'clear-translations'].includes(payload.action)) {
      if (!PAGE_TRANSLATION_ACTIONS.has(payload.action)&&(!context.conversationKey||payload.conversationKey !== context.conversationKey)) throw new Error('当前聊天对象已变化或尚未识别，请重新选择会话');
      if(payload.action==='fill-smart-reply')await fillMessageReply(payload.replyId,payload.text,commandId);
      else if (payload.action === 'fill-draft') {
        const element = composer();
        if (!element || !visible(element)) throw new Error('当前会话没有可用的文本输入框');
        if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 12000) throw new Error('填入文本无效或超过 12000 字符');
        const text = readDraft(element) + payload.text;
        if (text.length > 12000) throw new Error('追加后的草稿超过 12000 字符，已有草稿已保留');
        invalidate('已追加本地草稿'); await writeDraft(element, text, commandId);
      } else if (payload.action === 'clear-translations') {
        closeTranslationMenu();
        incomingGeneration++;
        activeTranslations=0;
        for (const record of messages.values()) { record.node?.remove(); record.node=null;record.renderState=null;delete record.settledResult;transitionIncomingMessage(record,'cleared',{result:''}); }
      } else {
        translationsVisible = payload.action === 'show-translations';
        if(!translationsVisible)closeTranslationMenu();
        for (const record of messages.values()) if (record.node) { record.node.hidden = !translationsVisible; record.node.style.display = translationsVisible ? 'block' : 'none'; }
      }
      result = { commandId, ok: true, conversationKey: context.conversationKey };
    }
    else if (!pending || payload.draftId !== pending.draftId || !validPending(pending)) throw new Error('原确认已失效，请重新翻译当前草稿');
    else if (!['send', 'fill', 'cancel', 'stage'].includes(payload.action)) throw new Error('未知草稿操作');
    else if (payload.action === 'cancel') {
      recordDiagnostic('cancel', 'cancelled');
      const record = pending;
      if (!record.stagedNative && record.phase === 'staged' && readDraft(record.element) === record.snapshot) await writeDraft(record.element, record.originalSnapshot, commandId);
      if (pending === record) pending = null;
      result = { commandId, ok: true, cancelled: true, submitted: false };
    }
    else if (payload.action === 'stage') {
      const record = pending;
      if (!(record.inputMode==='auxiliary'&&record.sourceElement===auxiliaryInput||record.stagedNative&&record.sourceElement===record.element) || record.phase !== 'translating' || activeCommit) throw new Error('两步翻译步骤已变化，请重新翻译');
      if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 12000) throw new Error('译文无效或超过 12000 字符');
      commit = { draftId: record.draftId, record, text: payload.text, stageOnly: true, restoreSnapshot: record.snapshot, cancelled: false, submitted: false };
      activeCommit = commit; record.phase = 'staging'; renderComposerStatus();
      const editPromise = writeDraft(record.element, payload.text, commandId); commit.editPromise = editPromise;
      await editPromise;
      if (commit.cancelled || pending !== record || stopped || generation !== record.generation || location.href !== record.href || composer() !== record.element || record.composerRevision !== composerRevision || conversationKey() !== record.conversationKey || !record.stagedNative&&readDraft(record.sourceElement) !== record.sourceSnapshot || readDraft(record.element) !== payload.text) throw new Error('翻译填入期间页面、对象或草稿已变化，未发送');
      record.originalSnapshot = commit.restoreSnapshot; record.snapshot = payload.text; record.phase = 'staged';
      if(record.stagedNative)record.sourceSnapshot=payload.text;
      record.sourceElement.focus(); renderDoubleInput();
      result = { commandId, ok: true, staged: true, submitted: false };
    }
    else {
      if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 12000) throw new Error('确认译文无效或超过 12000 字符');
      if (payload.action === 'send' && blocksChinese(payload.text)) throw new Error('文本含汉字，已阻止发送；请修改内容或关闭“禁止发中文”');
      const record = pending;
      if (payload.action === 'send' && activeCommit) throw new Error('上一条提交仍在处理中，请先核对网页聊天记录');
      if (payload.action === 'send') { commit = { draftId: record.draftId, record, text: payload.text, restoreSnapshot: record.stagedNative?record.snapshot:record.originalSnapshot ?? record.snapshot, cancelled: false, submitted: false }; activeCommit = commit; }
      pending = null;
      const editPromise = writeDraft(record.element, payload.text, commandId);
      if (commit) commit.editPromise = editPromise;
      await editPromise;
      if (payload.action === 'send') {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (commit.cancelled) throw new Error('本次提交已取消，草稿已保留');
        if (awaitingWhatsAppPolicy) throw new Error('正在加载 WhatsApp 发送配置，草稿已保留，请稍后再发送');
        if (stopped || pending && pending.draftId !== record.draftId || generation !== record.generation || location.href !== record.href || !record.element.isConnected || composer() !== record.element || record.sendScope!==undefined&&record.sendScope!==textSendScope(record.element) || record.composerRevision !== composerRevision || conversationKey(record.element) !== record.conversationKey || readDraft(record.element) !== payload.text || record.sourceElement !== record.element && (!record.sourceElement?.isConnected || readDraft(record.sourceElement) !== record.sourceSnapshot)) throw new Error('页面、会话或草稿已变化，译文留在输入框中');
        if(whatsappMediaPreview(record.element))throw new Error('附件预览已打开，普通文字发送已暂停');
        const button = record.sendButton ? telegramSilentSendButton(record.sendButton,record.element)&&record.sendButton : resolveSend(record.element);
        if (!button) throw new Error('未找到真实发送按钮，本次未发送');
        commit.submitted = true;
        approved = { button };
        try { button.click(); } finally { approved = null; }
        const deadline = Date.now() + 1500;
        while (record.element.isConnected && readDraft(record.element).trim() && Date.now() < deadline) {
          if (composer() !== record.element || conversationKey(record.element) !== record.conversationKey) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!record.element.isConnected || composer() !== record.element || conversationKey(record.element) !== record.conversationKey || readDraft(record.element).trim()) throw new Error('已触发原站发送，但未确认草稿清空，请核对站点消息后再操作');
        if (record.inputMode === 'auxiliary' && record.sourceElement?.isConnected && readDraft(record.sourceElement) === record.sourceSnapshot) record.sourceElement.value = '';
      }
      result = { commandId, ok: true, ...(commit ? { submitted: commit.submitted, cancelled: commit.cancelled } : {}) };
    }
    // Cancel is a cleanup acknowledgement, not a successful translation or
    // submission. It must not erase the failure that caused invalidation.
    if (payload.action!=='cancel'&&!PAGE_TRANSLATION_ACTIONS.has(payload.action)) runtimeReason = '';
  } catch (error) {
    if (commit && !commit.submitted && !commit.cancelled) {
      const record = commit.record, element = record?.element;
      if (!stopped && (!pending || commit.stageOnly && pending === record) && generation === record.generation && location.href === record.href && element?.isConnected && composer() === element && record.composerRevision === composerRevision && conversationKey() === record.conversationKey && readDraft(element) === commit.text) {
        try { await writeDraft(element, commit.restoreSnapshot ?? record.snapshot, commandId); }
        catch (restoreError) { error = new Error(`${error.message}；原草稿恢复失败：${restoreError.message}，请核对可见输入框`); }
      }
    }
    if (commit?.stageOnly && pending === commit.record) {
      // Report this command's failure before any cancellation can remove the
      // host request. A later cleanup of this draft must not touch a new one.
      const failedDraftId = pending.draftId;
      pending = null;
      rememberCommit(failedDraftId, {submitted:false,cancelled:true});
    }
    runtimeReason = error.message; result = { commandId, ok: false, ...replyContextErrorFields(error), ...(commit ? { submitted: commit.submitted, cancelled: commit.cancelled } : {}) };
  }
  if (commit) {
    if (activeCommit === commit) activeCommit = null;
    if (!commit.stageOnly || commit.cancelled) rememberCommit(commit.draftId, { submitted: commit.submitted, cancelled: commit.cancelled });
  }
  if (typeof payload.draftId === 'string') result.draftId = payload.draftId;
  if (!result.ok) recordDiagnostic('command', 'command-failed');
  result.pageToken = pageToken;
  result.conversationKey = context.conversationKey;
  completedCommands.set(commandId, result);
  if (completedCommands.size > 100) completedCommands.delete(completedCommands.keys().next().value);
  send('free:chat:command-result', result); status();
}
ipcRenderer.on('free:chat:command', (_event, payload) => { command(payload); });
ipcRenderer.on('free:chat:google-cooldown', (_event, active) => {
  if (stopped || typeof active !== 'boolean' || googleCoolingOrRecovering === active) return;
  googleCoolingOrRecovering = active;
  if (active) pump();
});
ipcRenderer.on('free:chat:staged-status', (_event, payload) => {
  if (inspectionOnly() || payload?.pageToken !== pageToken || payload.state !== 'error' || !(pending?.inputMode==='auxiliary'||pending?.stagedNative) || payload.draftId !== pending.draftId) return;
  invalidate('翻译未完成，原文已保留，请重试'); runtimeReason = '翻译未完成，原文已保留，请重试'; renderDoubleInput(); status();
});
ipcRenderer.on('free:chat:presentation', (_event,payload) => {
  if(stopped||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length!==1||typeof payload.active!=='boolean'||payload.active===presentationActive)return;
  presentationActive=payload.active;
  if(!presentationActive)return;
  // Reuse the normal scan's current-context/draft checks and complete message
  // recovery once; a queued scan must not repeat this full read immediately.
  // Background receiving, translation and validation never pause.
  clearTimeout(scanTimer);scan();renderDoubleInput();updateDoubleInputHeight();
});
ipcRenderer.on('free:chat:resume', (_event, payload) => {
  if(stopped||!payload||Object.keys(payload).length!==2||(payload.pageToken!==pageToken&&payload.pageToken!==resumePageToken)||payload.challenge===resumeChallenge||typeof payload.challenge!=='string'||!/^[-\w]{8,100}$/.test(payload.challenge))return;
  resumePageToken=payload.pageToken;resumeChallenge=payload.challenge;
  if(whatsAppSendPage())awaitingWhatsAppPolicy=true;
  invalidate('网页导航已取消，旧的发送确认已失效');generation++;incomingGeneration++;clearMessages();
  pageToken=crypto.randomUUID();unreadSignature='';telegramArrivalSignature='';lastPageState='';pairingObservation=null;
  send('free:chat:ready',{pageToken,historyBoundary,resumeChallenge:payload.challenge});
  refreshContext();send('free:chat:context',context);
});
ipcRenderer.on('free:chat:config', (_event, payload) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  if(whatsAppDocument||awaitingWhatsAppPolicy){
    if(payload.pageToken&&payload.pageToken!==pageToken)return;
    if(!payload.platform||(['whatsapp','whatsapp-pure'].includes(payload.platform)&&typeof payload.translation?.prohibitChinese!=='boolean')){
      awaitingWhatsAppPolicy=true;
      return;
    }
    awaitingWhatsAppPolicy=false;
  }
  // App language changes take effect after restart. Later config messages cannot
  // relabel existing or newly rendered bubbles in this page.
  if (guestButtonLocale === null) guestButtonLocale = ['en-US','vi'].includes(payload.settings?.locale) ? payload.settings.locale : 'zh-CN';
  recordDiagnostic('config');
  const wasIncomingAllowed = incomingAllowed();
  const nextIncoming = JSON.stringify([payload.platform,payload.customSelectors,payload.translation,payload.accountGroupTranslation,payload.settings?.historyTranslation,payload.settings?.pauseTransFromSelf,payload.settings?.readOnlyInspection,payload.conversationKey,payload.conversationTypes,payload.serviceReady,payload.serviceProvider,payload.configRevision]);
  const nextOutgoing = JSON.stringify([payload.platform, payload.customSelectors, payload.translation, payload.settings, payload.conversationKey, payload.conversationTypes, payload.serviceReady, payload.configRevision]);
  if (nextIncoming !== incomingSignature || nextOutgoing !== outgoingSignature) { invalidate('翻译配置已变化'); generation++; }
  const contextOnly=payload.contextOnly===true&&payload.platform===adapterName&&['whatsapp','whatsapp-pure'].includes(adapterName);
  if (nextIncoming !== incomingSignature&&!contextOnly) { incomingGeneration++; clearMessages();whatsappMessageDirections.clear(); }
  incomingSignature = nextIncoming; outgoingSignature = nextOutgoing; config = payload; configError = ''; runtimeReason = '';
  if(config.translation?.incoming!==true)closeTranslationMenu();
  adapterName = typeof payload.platform === 'string' ? payload.platform : '';
  adapter = adapters[adapterName] || null;
  if (adapterName === 'custom') {
    const selectors = payload.customSelectors;
    if (selectors && ['incoming', 'composer', 'send'].every(key => typeof selectors[key] === 'string' && selectors[key].length > 0 && selectors[key].length <= 1000)) {
      try { for (const selector of Object.values(selectors)) document.querySelector(selector); adapter = { ...selectors }; }
      catch { configError = '自定义 CSS 选择器无效'; }
    } else configError = '自定义页面需明确配置来信、输入框及发送按钮 CSS 选择器';
  }
  refreshContext();
  // Freeze existing history before publishing the newly enabled state. A host acknowledgement
  // with the same effective policy must not turn messages arriving after readiness into history.
  if (baselineNeeded || !wasIncomingAllowed && incomingAllowed()) captureBaseline();
  for (const [element,record] of messages) if(record.node){showTranslation(element,record);if(record.node)styleTranslation(record.node);}
  scheduleScan(); scheduleTelegramArrivals(); status();
});
function mutationNeedsScan(record) {
  const owned = node => (node.nodeType === 1 ? node : node.parentElement)?.closest?.('[data-free-translation], [data-free-draft-controls], [data-free-composer-status]');
  if (owned(record.target)) return false;
  // Inserting/removing our UI targets the native parent, not the authored node.
  // Inspect both sides of childList so translations do not schedule themselves.
  if (record.type === 'childList') {
    const changed = [...record.addedNodes, ...record.removedNodes];
    if (changed.length && changed.every(owned)) return false;
  }
  if (['whatsapp', 'whatsapp-pure'].includes(adapterName)) {
    const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    // Background group counters/previews cannot change the open conversation.
    // Keep selection transitions and the selected row fully observable; pending
    // sends also re-read native identity on input, preparation and commit.
    if (target?.closest('#pane-side') && !target.closest('[aria-selected="true"]')) {
      if (record.type === 'attributes' && (record.attributeName === 'aria-selected' || target.querySelector('[aria-selected="true"]'))) return true;
      if (record.type !== 'childList') return false;
      const selected = node => node.nodeType === 1 && (node.matches('[aria-selected="true"]') || node.querySelector('[aria-selected="true"]'));
      if (![...record.addedNodes, ...record.removedNodes].some(selected)) return false;
    }
  }
  return true;
}
function start() {
  const observer = new MutationObserver(records => {
    if (!records.some(mutationNeedsScan)) return;
    // Chromium can deliver editor mutations before the trusted input event.
    // Let that event update an editable, already-staged native draft first;
    // the scheduled scan still validates script-only edits, and every send
    // gesture/command retains its synchronous identity and draft checks.
    if (!(pending?.stagedNative && pending.phase === 'staged')) checkPending();
    scheduleMutationScan(records);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-id','data-mid','data-message-id', 'data-peer-id', 'data-chat-id', 'data-free-conversation', 'data-free-conversation-type', 'aria-selected', 'hidden', 'aria-hidden', 'disabled', 'aria-disabled'] });
  // Limited fallback for value assignments and URL changes that emit no DOM/input event.
  const fallback = setInterval(scheduleScan, 3000);
  // Metadata-only polling also sees background/non-open chats whose messages
  // never mount under #main. It does not classify a count increase as arrival.
  const unreadFallback = setInterval(()=>{publishWhatsAppUnread();publishTelegramUnread();publishTelegramArrivals();publishPageState();}, 1000);
  window.addEventListener('online',publishPageState);
  window.addEventListener('offline',publishPageState);
  window.addEventListener('flyme:telegram-context-ready',scheduleScan);
  window.addEventListener('flyme:telegram-context-ready',scheduleTelegramArrivals);
  window.addEventListener('flyme:telegram-arrival',scheduleTelegramArrivals);
  window.addEventListener('pagehide', () => { invalidate('页面已离开');clearDoubleInputLayout();for(const [element,record] of messages)if(record.ephemeral)discardIncomingMessage(element,record);messageReplyRequest=null;clearComposerStatus(); stopped = true; observer.disconnect(); clearInterval(fallback); clearInterval(unreadFallback); clearTimeout(unreadReadTimer);unreadReadTimer=null; clearTimeout(telegramArrivalTimer);telegramArrivalTimer=null; clearTimeout(scanTimer); clearTimeout(statusTimer); }, { once: true });
  scheduleScan();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
recordDiagnostic('ready');
send('free:chat:ready', { pageToken,historyBoundary });
