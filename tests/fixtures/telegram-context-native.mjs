// Self-authored metadata fixture, not Telegram code. No account, message or RPC API.
window.telegramContextModuleExecutions=(window.telegramContextModuleExecutions||0)+1;
export function Xp(){return window.telegramContextFixture?.global;}
export function Po(global){if(global!==window.telegramContextFixture?.global)throw Error('Wrong public global singleton');return window.telegramContextFixture?.list;}
export function qp(name,listener){if(name!=='apiUpdate')throw Error('Unexpected action observer');window.telegramContextFixture?.subscribe?.(listener);}
export function wf(){return window.telegramContextFixture?.serverTime?.()??Math.floor(Date.now()/1000);}
