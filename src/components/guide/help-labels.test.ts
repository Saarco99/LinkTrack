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
    [sections.morning, messages.contacts.form.fields.timezone],
    [sections.morning, campaigns.review.morning.label],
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
    [sections.phone, nav.settings],
    [sections.phone, nav.profile],
  ])("guide part %#: %s", (section, label) => {
    expect(textOf(section)).toContain(plain(label));
  });
});
