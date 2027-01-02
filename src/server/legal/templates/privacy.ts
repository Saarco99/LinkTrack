import { REVIEW_NOTE } from "./review-note";

/** Based on the built-in page (`privacyPolicy` in the messages), plus payments. */
export const privacyTemplate = `# Privacy policy

${REVIEW_NOTE}

LinkTrack helps artists send unreleased music privately and see who listened. This page explains what this LinkTrack keeps, and why. [[Your legal name or business name, and address]] runs it and is responsible for the data on it.

## Your account

Your name, email address and password (stored only as a secure hash), and your two-step sign-in settings if you turn them on. We use them to sign you in and to send account emails such as address confirmation and password reset. We also keep your time zone, which your browser tells us when you sign up and you can change in your profile, so that dates and times are right for you. We compare the mailboxes that accounts sign in with and send from, so that several free accounts of one person share one storage allowance.

## Signing in with another account

[[Keep this part only if your sign-in page offers it, and name the company.]] If you choose to sign in with an account you have elsewhere, that company shares your name, email address and account ID with LinkTrack. We use them only to sign you in. LinkTrack never sees that account's password and asks for nothing else from it.

## What you add

Your tracks, links, contacts, messages and settings. They belong to your workspace, and only members of your workspace can see them. The person who runs this LinkTrack sees account facts such as your email address, plan and storage used, but the admin screens never show your contacts, messages or tracks. Your artist profile (name, picture, bio and links) also shows on the listening pages you send, with your logo if you add one. A profile picture and a logo are stored without the camera details or location a photo can carry.

## Your public artist page

[[Keep this part only if artists can make a public page here.]] If you make an artist page, everybody can see it, and search engines may list it. It shows the name, picture, text and profile links of your artist profile, and the links, pictures, releases, dates and texts you put on it. If you add the part that plays music, everybody can hear 45 seconds of your tracks that are out and in the track pool. Your address for bookings is shown to people who press its button. The page is gone when you turn it off, and its content is deleted with your account. When you change the page's address, the old one stays yours for 90 days. When somebody sends the address in a chat, the chat app shows a picture with your name, photo, first line and address, and may keep a copy of it. LinkTrack sets no cookies on these pages. It counts how many people visit a page each day and how often its tracks are played there, and keeps only those numbers, for about 13 months. To count a visitor once a day, it holds a code made from their internet address and browser in the server's memory until shortly after the day ends. The code is never saved. Anybody can report a page to us. We then keep the reason and the words they wrote, and their email address only if they leave it because they want an answer. The artist does not see who sent a report. We delete a report 90 days after we decided about it, and at the latest after one year.

## People you send music to

For each private listening link, LinkTrack records first-party activity: when the page was opened, plays, how much and which parts were heard, downloads, feedback, answers to the artist's questions and replies. Each listening page shows a short notice about this and a link to stop getting messages, and emails include an opt-out link unless the artist turned it off. An artist's catalog page, a private page with more of their music for one person, records the same kind of activity for that person: visits, plays, how much was heard, downloads and answers. It has the same notice and opt-out link.

## Promos that artists send to you

[[Keep this part only if this server has the list "Sent to you".]] When an artist sends a promo by email with LinkTrack to the address of your account, you also find it in the list "Sent to you" in your inbox, if your plan has it. LinkTrack finds these promos by your confirmed email address, each time you open the list, and keeps no list about you. It is the same private link as in the email, so the artist sees the same things: that it was opened, what was played and what you answered. The artist does not see that you have an account or that you used the list. A promo leaves the list when its link ends, when the artist switches it off or deletes you as a contact, and when you opt out.

## Marks in downloads

[[Keep this part only if this server marks downloads: the listening pages say so beside the download button.]] Each download carries an inaudible mark that is unique to the recipient's link or catalog page. LinkTrack keeps the mark, which link and track it belongs to, and when that copy was first and last downloaded, so that the artist can see whose copy a leaked file is. The mark itself is random and holds no name. It is deleted when the link, the track or the contact is deleted. A file an artist checks for a mark is deleted as soon as the check ends.

## Email

Your promos leave from your own email account, with the server details you enter. Your mail password is stored encrypted and is never shown again.

## Notifications on your devices

If you turn on notifications for a device, your browser gives us an address for it, and we send short notices there. They travel through the company that makes your browser: Apple, Google, Mozilla or Microsoft. Notices are encrypted, so that company cannot read them. It can see that LinkTrack sent something to your browser, and when. A notice has numbers only, unless you turn on names and track titles for a device. Then notices there about music you sent privately show the name of a person and the title of a track, EP or album, and anyone who sees that screen can read them. A notice never has an email address. Besides the address, LinkTrack keeps what you want to be told about, for which of your contacts you want a notice of their own, whether a device shows names and titles, when it last sent you something, when you last opened LinkTrack in a browser with notifications, and when that was in each of these browsers. Notices go on when your sign-in has run out because you were away. Until the notifications end, LinkTrack also keeps that sign-in, with its IP address and the name of the browser. The address is deleted when you turn notifications off, when you sign out there, when you reset your password, when somebody else signs in there, when you have not been signed in there for 90 days, and with your account.

## Payments

If you buy a plan, [[name of the payment company]] handles the payment on its own pages. It gets your email address, an ID for your workspace and what you enter there. We never see or store your card details. We keep which plan you have, when it renews, and the amount, date and status of each payment.

## Selling, ads and trackers

LinkTrack does not sell your data, shows no ads, and uses no third-party analytics or trackers. Data is shared only with the companies named on this page, for the reason given.

[[Name any other company that handles data for you, such as the one that hosts your server or keeps your backups.]]

## Keeping and deleting

Data stays until you delete it or ask for your account to be deleted. When someone opts out, their address is kept in protected form so that they are not contacted again, also after an artist deletes the contact. When an artist deletes a contact who already got messages, LinkTrack keeps protected codes of the addresses those went to, so that the person can still opt out with the links in them. A code cannot be read back as the address, blocks nobody and is used for nothing else unless they opt out. Their catalog page closes at once and what it recorded is deleted; only one-way codes of its links are kept, so that they can still opt out there. The codes are kept for as long as the links in the messages can be used to opt out. Backups are kept for [[number]] days and then removed. Payment records are kept as long as tax law asks for.

## Your rights

You can ask for a copy of your data, to have it corrected, or to have it deleted. [[Add the rights and the data protection authority for the countries you serve.]]

## Contact

Questions and deletion requests: [[your support email address]].
`;
