import { AnswerPage, answerMetadata } from "@/components/public/answer-page";

export const generateMetadata = () => answerMetadata("listened");

export default function SeeWhoListenedPage() {
  return <AnswerPage page="listened" />;
}
