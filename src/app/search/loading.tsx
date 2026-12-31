import { ResultsPending } from "@/features/search/components/loading-results";

/** With this file, the home page can load the layout ahead of a search. */
export default function Loading() {
  return <ResultsPending />;
}
