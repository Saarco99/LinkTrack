import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AnswerPage, answerMetadata } from "@/components/public/answer-page";
import { marksAreOn } from "@/server/services/marked-downloads";

// Waits for the server to say whether it can mark downloads.
export const instant = false;

export const generateMetadata = () => answerMetadata("leaked");

/** Not found on a server that cannot trace a leak: no screen may promise it there. */
export default async function FindWhoLeakedPage() {
  await connection();
  if (!(await marksAreOn())) notFound();
  return <AnswerPage page="leaked" />;
}
