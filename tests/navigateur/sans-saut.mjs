// Un essai sauté ne compte pas comme réussi (R433-13) : test.skip, test.fixme ou un saut sous condition font échouer la suite, comme une suite vide.
export default class SansSaut {
  sautes = [];
  total = 0;
  onTestEnd(essai, resultat) {
    this.total++;
    if (resultat.status === "skipped" || essai.expectedStatus !== "passed") this.sautes.push(essai.titlePath().filter(Boolean).join(" › "));
  }
  onEnd(resultat) {
    if (resultat.status !== "passed" || (this.total && !this.sautes.length)) return;
    console.log(this.total ? `::error::${this.sautes.length} essai(s) sauté(s) ou attendu(s) en échec :\n  ${this.sautes.slice(0, 10).join("\n  ")}` : "::error::aucun essai joué");
    return { status: "failed" };
  }
  printsToStdio() { return false; }
}
