'use strict';
// Vercel entry point: every /api/* request is handled by the same code as the local server.
const { handler } = require('../server');

module.exports = handler;
