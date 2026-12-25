import { AnswerPage, answerMetadata } from "@/components/public/answer-page";

export const generateMetadata = () => answerMetadata("send");

export default function SendTracksPage() {
  return <AnswerPage page="send" />;
}
