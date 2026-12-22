export default defineNuxtPlugin(async (nuxtApp) => {
  const config = useRuntimeConfig();
  const dsn = config.public.sentryDsn;
  if (!dsn) {
    return;
  }

  const Sentry = await import("@sentry/vue");
  Sentry.init({
    app: nuxtApp.vueApp,
    dsn,
    environment: import.meta.dev ? "development" : "production",
    release: `trespass@${config.public.version}`,
    tracesSampleRate: 0,
    beforeSend(event) {
      event.user = undefined;
      return event;
    },
  });
});
