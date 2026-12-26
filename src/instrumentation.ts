/** Next.js runs this once when the server starts, and not during a build. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { serverKeyProblem } = await import("./env");
  const problem = serverKeyProblem();
  if (problem) {
    console.error(problem);
    // Throwing is not enough: the server would log it and keep serving.
    process.exit(1);
  }
}
