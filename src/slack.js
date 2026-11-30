import {Watchlist,watchOptions} from './watchlist.js';
import { loadNameIndex } from './name-lookup.js';
import { reactionOptions, slackReactor } from './reactions.js';
import { slackSender } from './slack-send.js';
import { App } from '@slack/bolt';
import { startupProvider } from './config.js';
import { createHandler, replyOptions } from './bot.js';
import { moodOptions } from './mood.js';
import { allowedChannels, channelHandler, joinAllowedPublicChannels } from './slack-events.js';

const provider = await startupProvider();
if (!process.env.SLACK_BOT_TOKEN || !process.env.SLACK_APP_TOKEN) throw new Error('Slack bot and Socket Mode app tokens are required.');
const channels = allowedChannels(process.env.SLACK_CHANNEL_IDS);
const app = new App({ token: process.env.SLACK_BOT_TOKEN, appToken: process.env.SLACK_APP_TOKEN, socketMode: true });
const watchConfig=watchOptions(process.env,channels);
const watch=watchConfig?new Watchlist({...watchConfig,provider,send:slackSender(app.client),mood:moodOptions(),onError:()=>console.error('Watchlist processing failed; no raw payload logged.')}):null;
const handler = createHandler({
  observe: watch ? (channel,quote)=>watch.observe(channel,quote) : undefined,
  provider,
  nameIndex: await loadNameIndex(process.env.STONKSBOT_HELSINKI_SYMBOLS_FILE),
  mood: moodOptions(),
  ...reactionOptions(),
  react: slackReactor(app.client),
  ...replyOptions(),
  repeatWindowMs: Number(process.env.STONKSBOT_REPEAT_WINDOW_MINUTES ?? 15) * 60_000,
  onError: error => console.error(/^Slack reaction failed \([a-z_]+\);/.test(error?.message??'')?error.message:'Quote handling failed; no raw provider payload logged.'),
  send: slackSender(app.client),
});
app.message(channelHandler(channels, handler));
app.event('app_mention',async ({event})=>{if(channels.has(event?.channel))await handler(event);});
const failedJoins = await joinAllowedPublicChannels(app.client, channels);
if (failedJoins.length) console.error(`Could not auto-join configured channel(s): ${failedJoins.join(', ')}. Check channels:join scope, reinstall app, or invite bot manually. Private channels require invitation. No automatic retry.`);
await app.start();
console.log('Stonksbot connected with explicitly configured provider and channel allowlist.');

// Local timer only. No provider calls outside a due regular-session slot.
if(watch){
  const tick=()=>watch.tick().catch(()=>console.error('Watchlist state unavailable; no automatic reset or lock removal.'));
  void tick();
  const timer=setInterval(()=>void tick(),60000);timer.unref();
}
