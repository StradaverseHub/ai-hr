import type {AccessPermissionCode} from './access-permission-model';
export type AccessEditorFailure=AccessPermissionCode|'system';
export type AccessEditorResult<T>={ok:true;value:T}|{ok:false;code:AccessEditorFailure};
