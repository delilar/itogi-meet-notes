import { makeHandler } from '../server/cloud.js';
import { summarizeViaGateway } from '../server/gateway.js';

const handle = makeHandler(summarizeViaGateway);

export default {
  fetch(request) {
    return handle(request);
  }
};
