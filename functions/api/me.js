import { json } from "../_shared.js";
export const onRequestGet = ({ data }) => json(data.user);
