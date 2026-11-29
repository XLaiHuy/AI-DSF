import { parentPort, workerData } from 'node:worker_threads'
import { simulateDebtPayoffStrategies, type PortfolioLoan } from '@fincopilot/financial-math'

export type PortfolioOptimization = { loans: PortfolioLoan[]; extraMonthlyBudgetVnd: string }

if (parentPort) {
  const { loans, extraMonthlyBudgetVnd } = workerData as PortfolioOptimization
  parentPort.postMessage(simulateDebtPayoffStrategies(loans, extraMonthlyBudgetVnd))
}
