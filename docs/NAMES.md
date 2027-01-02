# Names in the app

One thing has one name: in the menu, on its page, in the guide, in messages and in the changelog. Check this list before you write or change a text in [`en.json`](../src/i18n/messages/en.json), and add a line when a new thing gets a name.

## Pages and settings

| Use | Not | What it is |
|---|---|---|
| Listening page | Look, Your look | The page a recipient opens, and the settings for its colours, logo and words. The address stays `/settings/look` |
| Page version | Variant, template | A listening page with other words and questions for contacts with a role. Say "page version", not only "version": a track has versions too |
| Normal page | Default page, standard page | The listening page of everyone who has no page version |
| Your own questions | Custom questions, survey, poll | What an artist asks on a page version. People give an answer to a question and a comment in the comment box; feedback is all of it |
| “Will you play it?” | The play question, main question | LinkTrack's own question, always in these words on a page version. Only its “yes” is “will play” |
| EP or album | Release | 2 to 20 tracks sent as one private link. The list is "EPs and albums"; the address stays `/tracks/releases`. For an artist, a release is only music that is out or comes out: Release day, Release date, release link, and the Release on an artist page. A listening page still says "this release" to the people who listen |
| App theme | Appearance | The theme and colour of LinkTrack itself. The address stays `/settings/appearance` |
| Two-step sign-in | Two-factor authentication, 2FA | The code after the password. Apple's own setting keeps Apple's name |
| Landing in the inbox | Deliverability | The email settings that help a message reach the inbox |
| Choose numbers | Edit squares, Choose squares | Picking what Home and Sent count |

## Messages

| Use | Not | What it is |
|---|---|---|
| Needs your approval | Waiting for you | A draft the artist has not approved |
| Send by hand | Waiting for you | An approved message the artist sends in another app |
| Waiting to send | Queued | An approved email that LinkTrack will send |
| Played | Listened | More than 5 seconds of listening. A press on a store or SoundCloud link is never a play |
| Follow up with {name} | Follow-up draft | Planning a second message. LinkTrack writes a draft and sends nothing |
| Cancelled | Canceled | British spelling in every text |
| Link works for {n} days | Listening links expire after | How long a private link opens. The same words on a campaign, in a preset and in the line that sums them up |
| Plays per person | Plays per recipient | How often one person can play the track |

## People

| Use | Not | What it is |
|---|---|---|
| Priority | Tier | How important a contact is: A, B or C |
| How they take demos | Demo policy | What a label says about demos |
| Deleted contact | Erased contact, Contact removed | A person whose details were deleted |
| Import contacts (CSV file) | Import a spreadsheet | Excel files have to be saved as CSV first |

## Two rules

- No code in a text for artists: name the button ("the Nickname button"), not what it writes (`{{nickname}}`).
- Say what a person can do next, not what the software did inside.

Names in the code, in the database and in page addresses may differ. They stay as they are, so links and exports made earlier keep working: the CSV import reads the old column names too.
