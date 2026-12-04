// spec: farmer-experiments-fis-2026-11-30 (Task P2; server Task A3) - the three प्रयोग साथी routes. Each request and each answer is checked against the
// FIS API contract (sync-contract/schemas/fis-api.zod.ts): a request that does not fit is never sent, and an answer that does not fit is refused here
// (the caller then keeps the work waiting - an AI failure never blocks, the idea or observation stays saved raw).
import type { HttpTransport } from '../transport';
import {
    FisDraftRequest, FisDraftResponse, FisObservationRequest, FisObservationResponse, FisQuestionsRequest, FisQuestionsResponse,
    type FisDraftRequestType, type FisDraftResponseType, type FisObservationRequestType, type FisObservationResponseType,
    type FisQuestionsRequestType, type FisQuestionsResponseType,
} from '../../../../../../../sync-contract/schemas/fis-api.zod';

export async function fisQuestions(t: HttpTransport, request: FisQuestionsRequestType): Promise<FisQuestionsResponseType> {
    const response = await t.http.post<unknown>('/shramsafal/fis/questions', FisQuestionsRequest.parse(request));
    return FisQuestionsResponse.parse(response.data);
}

export async function fisDraft(t: HttpTransport, request: FisDraftRequestType): Promise<FisDraftResponseType> {
    const response = await t.http.post<unknown>('/shramsafal/fis/draft', FisDraftRequest.parse(request));
    return FisDraftResponse.parse(response.data);
}

export async function fisObservation(t: HttpTransport, request: FisObservationRequestType): Promise<FisObservationResponseType> {
    const response = await t.http.post<unknown>('/shramsafal/fis/observation', FisObservationRequest.parse(request));
    return FisObservationResponse.parse(response.data);
}
