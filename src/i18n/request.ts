import { getRequestConfig } from "next-intl/server";
import { defaultLocale } from "./config";

export default getRequestConfig(async () => {
  // One UI language per instance until Hebrew lands (PROJECT_CONTEXT §10.1).
  // Reading the locale from a cookie here would make every page dynamic.
  const locale = defaultLocale;
  return {
    locale,
    messages: (await import(`./messages/${locale}.json`)).default,
  };
});
