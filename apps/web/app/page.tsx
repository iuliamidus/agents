import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-8 py-24">
      <h1 className="text-4xl font-semibold tracking-tight">Open House</h1>
      <p className="text-zinc-600 dark:text-zinc-400">
        Governed agentic-commerce demo. Scout, Analyst, and Treasurer agents shop and pay through a
        policy/audit gateway.
      </p>
      <Link href="/runs" className="text-sm underline underline-offset-4">
        View runs →
      </Link>
    </main>
  );
}
