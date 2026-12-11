import posthog from 'posthog-js';

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN as string | undefined;
const host = import.meta.env.VITE_POSTHOG_HOST as string | undefined;

function reportMissing(name: string) {
  if (import.meta.env.DEV) {
    throw new Error(
      `${name} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${name} is configured`
    );
  }
}

if (token && host) {
  posthog.init(token, {
    api_host: host,
    defaults: '2025-05-24',
    // Capture uncaught errors and unhandled promise rejections
    capture_exceptions: {
      capture_unhandled_errors: true,
      capture_unhandled_rejections: true,
      capture_console_errors: false
    },
    // Structured logs sent via posthog.logger only; console output is not captured
    logs: {
      serviceName: 'ftc-team-directory-web',
      environment: import.meta.env.MODE
    }
  });
  posthog.logger.info('app_started', { mode: import.meta.env.MODE });
} else {
  if (!token) reportMissing('VITE_POSTHOG_PROJECT_TOKEN');
  if (!host) reportMissing('VITE_POSTHOG_HOST');
}

export default posthog;
