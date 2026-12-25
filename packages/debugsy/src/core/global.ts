import { createApi } from "./api";
import { currentStore } from "./store";

/** Works on the page's store, or on the request's in a server scope */
export const api = /*#__PURE__*/ createApi(currentStore);
