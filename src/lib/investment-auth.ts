import {getAuthenticatedUserId} from "./auth";
export const principal = getAuthenticatedUserId;
export const ownerScope = (owner:string) => ({userId:owner==="local-admin"?null:owner});
