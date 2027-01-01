import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";

/*
 * The help tells artists which button or field to use, so it must name it as
 * the screen does. When a label changes, this says which help text to update.
 */

const plain = (text: string) => text.replaceAll("’", "'");
const textOf = (part: unknown) => plain(JSON.stringify(part));

const { emailAccount, nav, releases, tracks, campaigns, sampleData, heatMap } = messages;
const sections = messages.guide.sections;
const doThis = (section: { do: readonly string[] }) => section.do;

describe("help texts use the labels on the screen", () => {
  it.each([
    nav.settings,
    emailAccount.guided.fromName,
    emailAccount.guided.fromEmail,
    emailAccount.guided.provider,
    emailAccount.guided.appPassword,
    emailAccount.guided.connect,
    emailAccount.guided.advanced,
    emailAccount.checks.test,
    emailAccount.checks.sendTestEmail,
    emailAccount.connected.change,
    emailAccount.form.save,
    emailAccount.form.limitsHeading,
    emailAccount.form.fields.fromEmail,
    emailAccount.form.fields.smtpHost,
    emailAccount.form.fields.smtpPort,
    emailAccount.form.fields.smtpSecurity,
    emailAccount.form.fields.smtpUsername,
    emailAccount.form.fields.smtpPassword,
    emailAccount.form.imapHeading,
    ...Object.values(emailAccount.guided.providers),
  ])("email setup: %s", (label) => {
    expect(textOf(messages.help.emailSetup)).toContain(plain(label));
  });

  it.each([
    [sections.sentToYou, nav.inbox],
    [sections.sentToYou, messages.pool.inbox.sent],
    [sections.sentToYou, messages.pool.sent.comment],
    [sections.look, nav.look],
    [sections.look, messages.look.logo.add],
    [sections.look, messages.look.save],
    [sections.look, messages.look.back.button],
    [sections.plan, nav.look],
    [sections.sampleData, sampleData.card.add],
    [sections.sampleData, sampleData.banner.remove],
    [sections.releases, tracks.allReleases],
    [sections.releases, releases.new],
    [sections.releases, releases.form.title],
    [sections.releases, releases.form.pick],
    [sections.releases, releases.form.add],
    [sections.releases, releases.form.create],
    [sections.releases, releases.send.start],
    [sections.templates, campaigns.templates.saveAs],
    [sections.templates, campaigns.templates.saveConfirm],
    [sections.templates, campaigns.templates.yours],
    [sections.templates, campaigns.templates.use],
    [sections.templates, campaigns.templatesButton],
    [sections.later, campaigns.review.later.button],
    [sections.later, campaigns.review.later.remove],
    [sections.copy, campaigns.runAgain.button],
    [sections.copy, campaigns.runAgain.who],
    [sections.copy, campaigns.runAgain.new],
    [sections.copy, campaigns.runAgain.continue],
    [sections.copy, campaigns.runAgain.confirm],
    [sections.heatMap, heatMap.title],
    [sections.support, tracks.support.heading],
    [sections.support, tracks.support.form.add],
    [sections.support, tracks.support.suggestions.heading],
    [sections.support, tracks.reports.heading],
    [sections.support, tracks.reports.preview],
    [sections.support, tracks.reports.create],
    [sections.support, tracks.reports.copy],
    [sections.support, tracks.reports.revoke],
    [sections.leaks, nav.leaks],
    [sections.leaks, tracks.findLeak],
    [sections.plan, nav.plan],
    [sections.soundcloud, messages.soundcloud.connect],
    [sections.soundcloud, messages.soundcloud.checkNow],
    [sections.soundcloud, messages.soundcloud.signal.heading],
    [sections.soundcloud, messages.soundcloud.disconnect.button],
    [sections.phone, messages.addToHome.button],
    [sections.phone, messages.addToHome.card.notNow],
    [sections.phone, messages.notifications.turnOn],
    [sections.phone, nav.settings],
    [sections.phone, nav.profile],
  ])("guide part %#: %s", (section, label) => {
    expect(textOf(section)).toContain(plain(label));
  });
});

describe("the guide's short steps", () => {
  it.each(Object.entries(sections))(
    "%s has at most five steps and a described picture",
    (_, part) => {
      expect(part.do.length).toBeGreaterThan(0);
      expect(part.do.length).toBeLessThanOrEqual(5);
      expect(part.alt.trim()).not.toBe("");
    },
  );

  it("opens with the main path, each step a part of the guide", () => {
    for (const step of Object.keys(messages.guide.overview.steps)) {
      expect(Object.keys(sections)).toContain(step);
    }
  });

  // The steps people follow without opening More must name the buttons too.
  it.each([
    [sections.account, messages.auth.signUp.submit],
    [sections.phone, messages.addToHome.button],
    [sections.sampleData, sampleData.card.add],
    [sections.sampleData, sampleData.banner.remove],
    [sections.profile, messages.profile.picture.add],
    [sections.look, messages.look.logo.add],
    [sections.look, messages.look.save],
    [sections.email, emailAccount.guided.connect],
    [sections.email, emailAccount.checks.sendTestEmail],
    [sections.tracks, tracks.new],
    [sections.tracks, tracks.import.fill],
    [sections.tracks, tracks.form.create],
    [sections.tracks, tracks.audio.add],
    [sections.releases, releases.new],
    [sections.releases, releases.form.create],
    [sections.releases, releases.send.start],
    [sections.contacts, messages.contacts.new],
    [sections.contacts, messages.contacts.form.create],
    [sections.contacts, messages.contacts.importCsv],
    [sections.campaign, campaigns.new],
    [sections.campaign, campaigns.settings.next],
    [sections.message, campaigns.templates.yours],
    [sections.message, campaigns.templates.use],
    [sections.templates, campaigns.templates.saveAs],
    [sections.templates, campaigns.templates.saveConfirm],
    [sections.templates, campaigns.templates.yours],
    [sections.templates, campaigns.templates.use],
    [sections.review, messages.deliverability.title],
    [sections.review, campaigns.review.selfTest.button],
    [sections.review, campaigns.review.approve],
    [sections.later, campaigns.review.later.button],
    [sections.byHand, messages.queue.copyAndOpen.soundcloud],
    [sections.byHand, messages.queue.copyOnly],
    [sections.byHand, messages.queue.copy],
    [sections.byHand, messages.queue.open.soundcloud],
    [sections.byHand, messages.queue.markSent],
    [sections.copy, campaigns.runAgain.continue],
    [sections.copy, campaigns.runAgain.confirm],
    [sections.heatMap, heatMap.title],
    [sections.support, tracks.support.heading],
    [sections.support, tracks.support.form.add],
    [sections.support, tracks.reports.heading],
    [sections.support, tracks.reports.create],
    [sections.support, tracks.reports.copy],
    [sections.releaseDay, tracks.releaseDay.start],
    [sections.replies, campaigns.review.markReplied],
    [sections.soundcloud, messages.soundcloud.connect],
    [sections.leaks, nav.leaks],
    [sections.optOuts, messages.contacts.erase.button],
    [sections.emailSettings, emailAccount.deliverability.title],
    [sections.emailSettings, emailAccount.deliverability.checkDomain],
    [sections.plan, nav.plan],
  ])("short steps %#: %s", (section, label) => {
    expect(textOf(doThis(section))).toContain(plain(label));
  });
});
