// Node's replayPlan.ts uses the same three ?raw tables as the web app.
// supportCsv.mjs resolves them to UTF-8 source strings before module load.
declare module "*.csv?raw" {
  const text: string;
  export default text;
}
