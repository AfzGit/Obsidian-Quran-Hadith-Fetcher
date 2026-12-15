/**
 * Serialize asynchronous preview renders and coalesce bursts.
 *
 * Starts the first render immediately, runs at most one at a time, and folds
 * requests made while a render is in flight or cooling down into one follow-up
 * of the latest state. `minIntervalMs` throttles follow-up renders; the first
 * render and the final queued state are never delayed away.
 */
export class CoalescingRenderQueue {
  private queued=false;
  private running=false;
  private chain:Promise<void>=Promise.resolve();
  private timerPending=false;
  private lastRenderAt=0;
  constructor(
    private readonly render:()=>Promise<void>, private readonly onError:(error:unknown)=>void=()=>{},
    private readonly minIntervalMs=0, ){}
  /** Queue a render and resolve once every render queued so far has finished. */
  request():Promise<void> {
    this.queued=true;
    if(this.running || this.timerPending) return this.chain; const remaining=Math.max(0, this.lastRenderAt+this.minIntervalMs-Date.now());
    this.running=true; this.chain=remaining>0 ? this.delayThenDrain(remaining) : this.drain(); return this.chain; }
  private async delayThenDrain(delay:number):Promise<void> {
    this.timerPending=true; await new Promise<void>(resolve=>{ window.setTimeout(resolve, delay); }); this.timerPending=false; await this.drain(); }
  private async drain():Promise<void> {
    try {
      while(this.queued){
        this.queued=false; this.lastRenderAt=Date.now();
        try { await this.render(); } catch(error){ this.onError(error); }
        if(this.queued && this.minIntervalMs>0){
          const remaining=this.lastRenderAt+this.minIntervalMs-Date.now();
          if(remaining>0) await new Promise<void>(resolve=>window.setTimeout(resolve, remaining)); }
      }
    } finally { this.running=false; }
  }
}
