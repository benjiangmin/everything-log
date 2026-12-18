import JobsFrame from "../load";

export const metadata = { title: "Job" };

// Settings → Jobs → one job's settings. (?delete=1: opened at "Delete?".)
export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ delete?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <JobsFrame view={{ job: id, deleting: sp.delete === "1" }} next={`/account/jobs/${id}`} />;
}
