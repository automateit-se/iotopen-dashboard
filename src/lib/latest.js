// The latest value of a topic. An app that imports history (e.g. the Solinteg integration) publishes old values on the
// same topics as the live ones, with their own old timestamps; IoT Open stores them in the log, but they are not the
// latest value. No imports, so it can be tested without a browser.

/** True when a message is older than the value already known for its topic: history, not a new value. */
export const isOlder = (known, entry) => !!known && Number(entry?.timestamp) < Number(known.timestamp || 0);
