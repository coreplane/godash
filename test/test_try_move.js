import assert from 'assert';
import godash from '../src';
import packaged from '..';

const {
    BLACK, WHITE, Board, Coordinate, tryMove, addMoveAndReturnKilled,
    followupKo, sgfPointToCoordinate: point, coordinateToSgfPoint,
} = godash;

function position(black, white, size = 9) {
    const stones = [];
    black.forEach(p => stones.push(point(p), BLACK));
    white.forEach(p => stones.push(point(p), WHITE));
    return new Board(size, ...stones);
}

// Snapshot serialization depends on iteration order, even for equal boards.
function entries(board) {
    return board.moves.entrySeq().toArray().map(([p, color]) => [coordinateToSgfPoint(p), color]);
}

function checkMove(board, move, color) {
    const before = entries(board);
    const coord = point(move);
    const [expected, killed] = addMoveAndReturnKilled(board, coord, color);
    const result = tryMove(board, coord, color);
    assert.ok(result);
    assert.deepStrictEqual(entries(board), before);
    assert.deepStrictEqual(entries(result.board), entries(expected));
    assert.ok(result.captured.equals(killed));
    const ko = followupKo(board, coord, color);
    assert.ok(ko ? ko.equals(result.followupKo) : result.followupKo === null);
    return result;
}

describe('tryMove', function() {
    it('rejects an occupied point, invalid coordinates and invalid colors', function() {
        const board = position(['aa'], []);
        assert.strictEqual(tryMove(board, point('aa'), BLACK), null);
        assert.strictEqual(tryMove(board, point('aa'), WHITE), null);
        assert.strictEqual(tryMove(board, point('bb'), 'red'), null);
        for (const [x, y] of [[-1, 2], [2, -1], [9, 2], [2, 9], [0.5, 0], [0, NaN]]) {
            assert.strictEqual(tryMove(board, new Coordinate(x, y), WHITE), null);
        }
        assert.deepStrictEqual(entries(board), [['aa', BLACK]]);
    });

    it('uses the current board size when checking liberties in a corner', function() {
        for (const size of [9, 13, 19, 9]) {
            const board = position([], ['hi', 'ih'], size);
            if (size === 9) {
                assert.strictEqual(tryMove(board, point('ii'), BLACK), null);
            } else {
                assert.strictEqual(checkMove(board, 'ii', BLACK).captured.size, 0);
            }
        }
    });

    it('reuses cached neighbors for standard boards after switching sizes', function() {
        // A single captured stone is the immutable coordinate from the neighbor list.
        const capture = size => tryMove(position(['ab'], ['aa'], size), point('ba'), BLACK).captured.first();
        const sizes = [9, 13, 19];
        const corners = sizes.map(capture);
        capture(5);
        capture(7);
        sizes.forEach((size, i) => assert.strictEqual(capture(size), corners[i]));
    });

    it('keeps custom sizes separate even when two points have the same index', function() {
        // Both points have index 24. Only the corner has no liberties.
        const five = position([], ['de', 'ed'], 5);
        const seven = position([], ['de', 'ed'], 7);
        assert.strictEqual(tryMove(five, point('ee'), BLACK), null);
        checkMove(seven, 'dd', BLACK);
        assert.strictEqual(tryMove(five, point('ee'), BLACK), null);
    });

    it('checks the liberties of the whole friendly group before rejecting suicide', function() {
        const blocked = position(['aa'], ['ab', 'bb', 'ca']);
        assert.strictEqual(tryMove(blocked, point('ba'), BLACK), null);
        checkMove(position(['aa'], ['bb', 'ca']), 'ba', BLACK);
    });

    it('allows a recorded lesson to demonstrate a suicide that live play rejects', function() {
        const board = position([], ['ab', 'ba']);
        const move = point('aa');
        assert.strictEqual(tryMove(board, move, BLACK), null);
        const [replayed, captured] = godash.addMoveAndReturnKilledNoCheck(board, move, BLACK);
        assert.strictEqual(replayed.moves.get(move), BLACK);
        assert.ok(captured.isEmpty());
    });

    it('allows a capture with no other liberty and identifies the ko point', function() {
        const board = position(['fe', 'ef', 'de'], ['ee', 'dd', 'fd', 'ec']);
        const result = checkMove(board, 'ed', BLACK);
        assert.ok(result.followupKo.equals(point('ee')));
        assert.ok(result.captured.has(point('ee')));
    });

    it('allows a snapback when the capturing stone joins a friendly stone', function() {
        const board = position(['ab', 'ca'], ['aa', 'bb', 'cb', 'da']);
        const result = checkMove(board, 'ba', BLACK);
        assert.strictEqual(result.followupKo, null);
        assert.strictEqual(checkMove(result.board, 'aa', WHITE).captured.size, 2);
    });

    it('counts a group touching twice only once', function() {
        const board = position(['ca', 'cb', 'bc', 'ac'], ['aa', 'ba', 'ab']);
        assert.strictEqual(checkMove(board, 'bb', BLACK).captured.size, 3);
    });

    it('captures two separate groups on the edge', function() {
        const board = position(['ab', 'da', 'cb'], ['aa', 'ca']);
        const {captured} = checkMove(board, 'ba', BLACK);
        assert.strictEqual(captured.size, 2);
        assert.ok(godash.removeStones(board, captured).equals(position(['ab', 'da', 'cb'], [])));
    });

    it('finds a distant liberty and captures the chain only when it is filled', function() {
        const columns = 'abcdefghijklmnopqrs'.split('');
        const black = columns.map(x => x + 'a');
        const white = columns.slice(1, -1).map(x => x + 'b');
        const first = checkMove(position(black, white, 19), 'ab', WHITE);
        assert.strictEqual(first.captured.size, 0);
        assert.strictEqual(checkMove(first.board, 'sb', WHITE).captured.size, 19);
    });

    it('preserves move iteration order on early captures', function() {
        let board = new Board(9);
        ['ab', 'aa', 'bb', 'dd', 'ba'].forEach((move, i) => {
            board = checkMove(board, move, i % 2 ? WHITE : BLACK).board;
        });
    });
});

describe('packaged tryMove', function() {
    for (const size of [5, 9, 13, 19]) {
        it(`matches the existing move functions in a seeded ${size}x${size} game`, function() {
            let expected = new Board(size);
            let actual = new packaged.Board(size);
            let color = BLACK;
            let ko = null;
            // Park-Miller with a fixed seed exercises captures, ko and rejected moves.
            let seed = 42;
            for (let i = 0; i < 2 * size * size; i++) {
                seed = seed * 16807 % 2147483647;
                const index = seed % (size * size);
                const coord = new Coordinate(index % size, Math.floor(index / size));
                if (ko && ko.equals(coord)) continue;

                const label = `attempt ${i + 1}, ${color} at ${coordinateToSgfPoint(coord)}`;
                const result = packaged.tryMove(actual, new packaged.Coordinate(coord.x, coord.y), color);
                if (expected.moves.has(coord) || !godash.isLegalMove(expected, coord, color)) {
                    assert.strictEqual(result, null, label);
                    continue;
                }

                const [next, captured] = godash.addMoveAndReturnKilledNoCheck(expected, coord, color);
                ko = followupKo(expected, coord, color);
                assert.ok(result, label);
                assert.deepStrictEqual(entries(result.board), entries(next), label);
                assert.deepStrictEqual(result.captured.toArray().map(coordinateToSgfPoint),
                    captured.toArray().map(coordinateToSgfPoint), label);
                assert.strictEqual(result.followupKo && coordinateToSgfPoint(result.followupKo),
                    ko && coordinateToSgfPoint(ko), label);
                expected = next;
                actual = result.board;
                color = godash.oppositeColor(color);
            }
        });
    }
});
