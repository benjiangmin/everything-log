import JobsFrame from "./load";

export const metadata = { title: "Jobs" };

// Settings → Jobs: your jobs (each opens its own page), beside your color theme and categories.
export default function JobsPage() {
  return <JobsFrame view="list" next="/account/jobs" />;
}
