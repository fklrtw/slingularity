/**
 * Dedicated Web Worker that runs Demo Player trajectory planning off the main thread.
 * Made with the help of Gemini.
 */
import { createEmptyDemoPlayerPlan, planDemoPlayerRelease } from './demo-player';
import {
  buildDemoWorkerPlanResponse,
  type DemoWorkerPlanRequest,
  deserializeDemoPlanRequest,
} from './demo-player-worker-protocol';

// reusable worker-scoped plan buffer to minimize allocations across requests
const workerPlanBuffer = createEmptyDemoPlayerPlan();

self.onmessage = (event: MessageEvent<DemoWorkerPlanRequest>) => {
  const request = event.data;
  const planParams = deserializeDemoPlanRequest(request);
  planParams.outPlan = workerPlanBuffer;

  const computedPlan = planDemoPlayerRelease(planParams);
  const { response, transfer } = buildDemoWorkerPlanResponse(request, computedPlan);
  self.postMessage(response, { transfer });
};
