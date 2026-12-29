import { CLIENT_MESSAGES, pickMessages } from "../client-messages";
import messages from "../messages/en.json";

// In the app, the build runs this file and puts its result in its place
// (scripts/app-texts-loader.mjs), so the browser gets the picked texts and not
// the whole catalog. Another language needs a file like this one.
export default pickMessages(messages, CLIENT_MESSAGES.app);
