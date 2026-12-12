/**
 * Text rendering for values that cross the Python sandbox boundary.
 *
 * The binding converts Python values into a small set of JavaScript shapes
 * (documented in `@pydantic/monty`): primitives, `Array` (list and tuple),
 * `Map` (dict), `Set` (set and frozenset), `Buffer` (bytes), and tagged marker
 * objects for datetime, decimal, complex, and builtin values. This module turns
 * those shapes into the compact text a model reads in a tool result, matching
 * Python's own rendering where that is unambiguous and degrading gracefully
 * everywhere else.
 * @module chatdsh/format
 */
/** Nesting depth at which a container renders as an ellipsis. */
const MAX_DEPTH = 6;
/** Marker type names that carry no useful value for a reader. */
const OPAQUE_MARKERS = new Set(['Module', 'ClassInstance', 'FileHandle']);
/**
 * Test whether a value is a tagger marker object from the binding.
 * @param value - candidate object.
 * @returns whether it carries a string `__monty_type__` tag.
 */
function isMarker(value) {
    const tag = value.__monty_type__;
    return typeof tag === 'string';
}
/**
 * Read a string field of an unknown record.
 * @param value - record to read.
 * @param field - property name.
 * @returns the string, or undefined when absent or not a string.
 */
function textField(value, field) {
    const candidate = value[field];
    return typeof candidate === 'string' ? candidate : undefined;
}
/**
 * Read a numeric field of an unknown record.
 * @param value - record to read.
 * @param field - property name.
 * @returns the finite number, or undefined when absent or not a number.
 */
function numberField(value, field) {
    const candidate = value[field];
    return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : undefined;
}
/**
 * Truncate text to a character cap, appending how much was dropped.
 * @param text - text to bound.
 * @param maxChars - cap in characters, or a non-positive value for no cap.
 * @returns the text, or its head plus a truncation note.
 */
export function truncateText(text, maxChars) {
    if (!Number.isFinite(maxChars) || maxChars <= 0 || text.length <= maxChars)
        return text;
    const dropped = text.length - maxChars;
    return `${text.slice(0, maxChars)}\n… [truncated ${dropped} characters]`;
}
/**
 * Render a Python float the way Python does.
 * @param value - finite, infinite, or NaN number.
 * @returns Python's text form.
 */
function renderNumber(value) {
    if (Number.isNaN(value))
        return 'nan';
    if (value === Number.POSITIVE_INFINITY)
        return 'inf';
    if (value === Number.NEGATIVE_INFINITY)
        return '-inf';
    if (Object.is(value, -0))
        return '-0.0';
    if (Number.isInteger(value) && Math.abs(value) < 1e21)
        return String(value);
    return String(value);
}
/**
 * Pad a number to two digits.
 * @param value - non-negative integer.
 * @returns zero-padded text.
 */
function pad2(value) {
    return String(value).padStart(2, '0');
}
/**
 * Format a decimal fraction with trailing zeros removed.
 * @param microseconds - microseconds of a time value.
 * @returns `.ffffff` with trailing zeros dropped, or an empty string.
 */
function fractionText(microseconds) {
    if (microseconds === 0)
        return '';
    return `.${String(microseconds).padStart(6, '0').replace(/0+$/, '')}`;
}
/**
 * Format a UTC offset as Python does.
 * @param seconds - offset from UTC in seconds, when present.
 * @returns `+HH:MM`, `-HH:MM`, or an empty string for UTC.
 */
function offsetText(seconds) {
    if (seconds === undefined || seconds === 0)
        return '';
    const sign = seconds < 0 ? '-' : '+';
    const absolute = Math.abs(seconds);
    return `${sign}${pad2(Math.floor(absolute / 3600))}:${pad2(Math.floor((absolute % 3600) / 60))}`;
}
/**
 * Render one string inside a container, Python-style.
 * @param text - raw string.
 * @returns the string in single quotes with Python escapes.
 */
function reprString(text) {
    const body = text
        .replaceAll('\\', '\\\\')
        .replaceAll("'", "\\'")
        .replaceAll('\n', '\\n')
        .replaceAll('\r', '\\r')
        .replaceAll('\t', '\\t');
    return `'${body}'`;
}
/**
 * Render bytes as a Python bytes literal.
 * @param bytes - Node buffer or any byte view.
 * @returns the `b'…'` literal.
 */
function renderBytes(bytes) {
    const parts = [];
    for (const byte of new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)) {
        if (byte === 0x5c)
            parts.push('\\\\');
        else if (byte === 0x27)
            parts.push("\\'");
        else if (byte === 0x0a)
            parts.push('\\n');
        else if (byte === 0x0d)
            parts.push('\\r');
        else if (byte === 0x09)
            parts.push('\\t');
        else if (byte >= 0x20 && byte < 0x7f)
            parts.push(String.fromCharCode(byte));
        else
            parts.push(`\\x${byte.toString(16).padStart(2, '0')}`);
    }
    return `b'${parts.join('')}'`;
}
/**
 * Render one tagged marker object.
 * @param tag - `__monty_type__` tag value.
 * @param value - the marker object itself.
 * @returns rendered text, or undefined when the marker is not understood.
 */
function renderMarker(tag, value) {
    switch (tag) {
        case 'Date':
            return `${numberField(value, 'year') ?? ''}-${pad2(numberField(value, 'month') ?? 0)}-${pad2(numberField(value, 'day') ?? 0)}`;
        case 'DateTime':
            return `${numberField(value, 'year') ?? ''}-${pad2(numberField(value, 'month') ?? 0)}-${pad2(numberField(value, 'day') ?? 0)} ${pad2(numberField(value, 'hour') ?? 0)}:${pad2(numberField(value, 'minute') ?? 0)}:${pad2(numberField(value, 'second') ?? 0)}${fractionText(numberField(value, 'microsecond') ?? 0)}${offsetText(numberField(value, 'offsetSeconds'))}`;
        case 'Time':
            return `${pad2(numberField(value, 'hour') ?? 0)}:${pad2(numberField(value, 'minute') ?? 0)}:${pad2(numberField(value, 'second') ?? 0)}${fractionText(numberField(value, 'microsecond') ?? 0)}${offsetText(numberField(value, 'offsetSeconds'))}`;
        case 'TimeDelta': {
            const microseconds = numberField(value, 'microseconds') ?? 0;
            const seconds = numberField(value, 'seconds') ?? 0;
            const days = numberField(value, 'days') ?? 0;
            const clock = `${pad2(Math.floor(seconds / 3600))}:${pad2(Math.floor((seconds % 3600) / 60))}:${pad2(seconds % 60)}`;
            return `${days} day${Math.abs(days) === 1 ? '' : 's'}, ${clock}${fractionText(microseconds)}`;
        }
        case 'Decimal':
            return `Decimal(${reprString(textField(value, 'value') ?? '')})`;
        case 'TimeZone': {
            const name = textField(value, 'name');
            const offset = offsetText(numberField(value, 'offsetSeconds'));
            return `timezone(${name ?? (offset === '' ? 'UTC' : offset)})`;
        }
        case 'Exception':
            return `${textField(value, 'excType') ?? 'Exception'}: ${textField(value, 'message') ?? ''}`;
        case 'Type':
            return textField(value, 'value') ?? '<type>';
        case 'BuiltinFunction':
            return textField(value, 'value') ?? '<builtin>';
        case 'Complex': {
            const real = renderNumber(numberField(value, 'real') ?? 0);
            const imaginary = renderNumber(numberField(value, 'imag') ?? 0);
            return `(${real}${imaginary.startsWith('-') ? '' : '+'}${imaginary}j)`;
        }
        default:
            return undefined;
    }
}
/**
 * Render one value.
 * @param value - value converted from the sandbox.
 * @param depth - current nesting depth.
 * @returns rendered text, or undefined for a value that prints nothing.
 */
function render(value, depth) {
    if (value === null || value === undefined)
        return undefined;
    if (depth > MAX_DEPTH)
        return '…';
    switch (typeof value) {
        case 'string':
            return value;
        case 'boolean':
            return value ? 'True' : 'False';
        case 'number':
            return renderNumber(value);
        case 'bigint':
            return String(value);
        case 'function':
            return '<function>';
        case 'object':
            return renderObject(value, depth);
        default:
            return String(value);
    }
}
/**
 * Render one element inside a container, where a string must stay
 * distinguishable from bare text.
 * @param item - element value.
 * @param depth - current nesting depth.
 * @returns rendered text.
 */
function renderItem(item, depth) {
    if (typeof item === 'string')
        return reprString(item);
    return render(item, depth) ?? 'None';
}
/**
 * Render one object-shaped Python value.
 * @param value - non-null object from the sandbox.
 * @param depth - current nesting depth.
 * @returns rendered text, or undefined for a value that prints nothing.
 */
function renderObject(value, depth) {
    if (isMarker(value)) {
        if (OPAQUE_MARKERS.has(value.__monty_type__))
            return `<${value.__monty_type__.toLowerCase()}>`;
        return renderMarker(value.__monty_type__, value);
    }
    if (ArrayBuffer.isView(value))
        return renderBytes(value);
    if (Array.isArray(value)) {
        const items = value.map(item => renderItem(item, depth + 1));
        if (value.__tuple__ === true) {
            if (items.length === 1)
                return `(${items[0] ?? 'None'},)`;
            return `(${items.join(', ')})`;
        }
        return `[${items.join(', ')}]`;
    }
    if (value instanceof Map) {
        const entries = [...value.entries()].map(([key, item]) => {
            const renderedKey = typeof key === 'string' ? reprString(key) : render(key, depth + 1) ?? 'None';
            return `${renderedKey}: ${renderItem(item, depth + 1)}`;
        });
        return `{${entries.join(', ')}}`;
    }
    if (value instanceof Set) {
        const items = [...value].map(item => renderItem(item, depth + 1));
        return items.length === 0 ? 'set()' : `{${items.join(', ')}}`;
    }
    try {
        return JSON.stringify(value) ?? String(value);
    }
    catch {
        return String(value);
    }
}
/**
 * Render the trailing expression of one `run_python` call.
 *
 * `None` renders as nothing, matching a Python REPL: a call that only printed
 * output therefore has no result line. Text is capped so one deep or wide value
 * cannot flood the request.
 * @param value - value returned by the sandbox.
 * @param maxChars - cap on the rendered text in characters.
 * @returns rendered text, or undefined when the value prints nothing.
 */
export function renderPythonValue(value, maxChars = 4000) {
    const text = render(value, 0);
    if (text === undefined)
        return undefined;
    return truncateText(text, maxChars);
}
//# sourceMappingURL=format.js.map