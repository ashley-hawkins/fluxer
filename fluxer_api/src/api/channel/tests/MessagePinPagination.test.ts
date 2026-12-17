// SPDX-License-Identifier: AGPL-3.0-or-later

import {pinMessage, sendChannelMessage, setupTestGuildWithMembers} from '@app/api/channel/tests/ChannelTestUtils';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {wait} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import type {ChannelPinsResponse} from '@fluxer/schema/src/domains/message/MessageResponseSchemas';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';

const PIN_COUNT = 60;

describe('Message pin pagination', () => {
	let harness: ApiTestHarness;

	beforeAll(async () => {
		harness = await createApiTestHarness();
	});

	beforeEach(async () => {
		await harness.reset();
	});

	afterAll(async () => {
		await harness?.shutdown();
	});

	async function listPins(token: string, channelId: string, query: string = ''): Promise<ChannelPinsResponse> {
		return createBuilder<ChannelPinsResponse>(harness, token)
			.get(`/channels/${channelId}/messages/pins${query}`)
			.execute();
	}

	// Each pin gets its own millisecond so pinned timestamps never tie.
	async function pinManyMessages(token: string, channelId: string): Promise<Array<string>> {
		const pinnedOldestFirst: Array<string> = [];
		for (let i = 0; i < PIN_COUNT; i++) {
			const message = await sendChannelMessage(harness, token, channelId, `pin ${i}`);
			await pinMessage(harness, token, channelId, message.id);
			pinnedOldestFirst.push(message.id);
			const pinnedBy = Date.now();
			while (Date.now() <= pinnedBy) await wait(1);
		}
		return pinnedOldestFirst.reverse();
	}

	it('returns the newest pins first when a channel has more pins than one page', async () => {
		const {owner, systemChannel} = await setupTestGuildWithMembers(harness, 0);
		const newestFirst = await pinManyMessages(owner.token, systemChannel.id);

		const defaultPage = await listPins(owner.token, systemChannel.id);
		expect(defaultPage.items.map((item) => item.message.id)).toEqual(newestFirst.slice(0, 50));
		expect(defaultPage.has_more).toBe(true);

		const smallPage = await listPins(owner.token, systemChannel.id, '?limit=25');
		expect(smallPage.items.map((item) => item.message.id)).toEqual(newestFirst.slice(0, 25));
		expect(smallPage.has_more).toBe(true);

		const largePage = await listPins(owner.token, systemChannel.id, '?limit=50');
		expect(largePage.items.slice(0, 25).map((item) => item.message.id)).toEqual(
			smallPage.items.map((item) => item.message.id),
		);
	});

	it('returns the newest pins older than the before timestamp', async () => {
		const {owner, systemChannel} = await setupTestGuildWithMembers(harness, 0);
		const newestFirst = await pinManyMessages(owner.token, systemChannel.id);

		const firstPage = await listPins(owner.token, systemChannel.id, '?limit=25');
		const cursor = firstPage.items[19]!;
		expect(cursor.message.id).toBe(newestFirst[19]);

		const page = await listPins(
			owner.token,
			systemChannel.id,
			`?limit=25&before=${encodeURIComponent(cursor.pinned_at)}`,
		);
		expect(page.items.map((item) => item.message.id)).toEqual(newestFirst.slice(20, 45));
		expect(page.has_more).toBe(true);
		for (const item of page.items) {
			expect(new Date(item.pinned_at).getTime()).toBeLessThan(new Date(cursor.pinned_at).getTime());
		}
	});

	it('pages through every pin newest first using before', async () => {
		const {owner, systemChannel} = await setupTestGuildWithMembers(harness, 0);
		const newestFirst = await pinManyMessages(owner.token, systemChannel.id);

		const seen: Array<string> = [];
		let query = '?limit=25';
		for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
			const page = await listPins(owner.token, systemChannel.id, query);
			seen.push(...page.items.map((item) => item.message.id));
			if (!page.has_more) break;
			query = `?limit=25&before=${encodeURIComponent(page.items[page.items.length - 1]!.pinned_at)}`;
		}
		expect(seen).toEqual(newestFirst);
	});
});
