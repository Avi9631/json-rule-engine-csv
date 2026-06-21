const OPERATORS = new Set(["!", "==", "!=", ">", "<", ">=", "<=", "&&", "||", "IN"]);

export function compileExpression(source, options = {}) {
  if (!source?.trim()) return null;
  const tokens = lex(source, options);
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];

  function primary(depth) {
    if (depth > (options.maxExpressionDepth ?? 32)) throw new Error("Expression exceeds depth limit");
    const token = take();
    if (!token) throw new Error("Unexpected end of expression");
    if (token.type === "!") return { type: "not", value: primary(depth + 1) };
    if (token.type === "(") {
      const value = expression(0, depth + 1);
      if (take()?.type !== ")") throw new Error("Expected closing parenthesis");
      return value;
    }
    if (token.type === "[") {
      const values = [];
      while (peek()?.type !== "]") {
        const item = take();
        if (!item || !["literal"].includes(item.type)) throw new Error("IN arrays accept literals only");
        values.push(item.value);
        if (peek()?.type === ",") take();
        else break;
      }
      if (take()?.type !== "]") throw new Error("Expected closing bracket");
      return { type: "literal", value: values };
    }
    if (token.type === "identifier") return { type: "reference", path: token.value };
    if (token.type === "literal") return { type: "literal", value: token.value };
    throw new Error(`Unexpected token "${token.value ?? token.type}"`);
  }

  const precedence = { "||": 1, "&&": 2, "==": 3, "!=": 3, IN: 3, ">": 4, "<": 4, ">=": 4, "<=": 4 };
  function expression(minimum, depth) {
    let left = primary(depth);
    while (OPERATORS.has(peek()?.type) && peek().type !== "!" && precedence[peek().type] >= minimum) {
      const operator = take().type;
      const right = expression(precedence[operator] + 1, depth + 1);
      left = { type: "binary", operator, left, right };
    }
    return left;
  }

  const ast = expression(0, 0);
  if (cursor !== tokens.length) throw new Error(`Unexpected token "${peek().value ?? peek().type}"`);
  const references = new Set();
  visit(ast, (node) => {
    if (node.type === "reference") references.add(node.path);
  });
  return { ast, references: Object.freeze([...references]) };
}

function lex(source, options) {
  const tokens = [];
  const maxTokens = options.maxExpressionTokens ?? 256;
  let index = 0;
  while (index < source.length) {
    if (/\s/.test(source[index])) {
      index += 1;
      continue;
    }
    const rest = source.slice(index);
    const operator = /^(==|!=|>=|<=|&&|\|\||>|<|!|\(|\)|\[|\]|,)/.exec(rest);
    if (operator) {
      tokens.push({ type: operator[1] });
      index += operator[1].length;
    } else {
      const keyword = /^IN\b/.exec(rest);
      if (keyword) {
        tokens.push({ type: "IN" });
        index += 2;
      } else if (source[index] === '"' || source[index] === "'") {
        const quote = source[index++];
        let value = "";
        let closed = false;
        while (index < source.length) {
          if (source[index] === "\\") {
            index += 1;
            if (index >= source.length) throw new Error("Invalid string escape");
            const escapes = { n: "\n", r: "\r", t: "\t" };
            value += escapes[source[index]] ?? source[index];
            index += 1;
          } else if (source[index] === quote) {
            index += 1;
            closed = true;
            break;
          } else value += source[index++];
        }
        if (!closed) throw new Error("Unterminated string");
        tokens.push({ type: "literal", value });
      } else {
        const number = /^-?(?:\d+\.?\d*|\.\d+)/.exec(rest);
        const word = /^[A-Za-z_$][A-Za-z0-9_$.-]*/.exec(rest);
        if (number) {
          tokens.push({ type: "literal", value: Number(number[0]) });
          index += number[0].length;
        } else if (word) {
          const value = word[0];
          const literals = { true: true, false: false, null: null };
          tokens.push(
            Object.hasOwn(literals, value)
              ? { type: "literal", value: literals[value] }
              : { type: "identifier", value },
          );
          index += value.length;
        } else throw new Error(`Invalid expression character "${source[index]}"`);
      }
    }
    if (tokens.length > maxTokens) throw new Error("Expression exceeds token limit");
  }
  return tokens;
}

function visit(node, callback) {
  callback(node);
  if (node.type === "not") visit(node.value, callback);
  if (node.type === "binary") {
    visit(node.left, callback);
    visit(node.right, callback);
  }
}

export function evaluateExpression(compiled, resolve) {
  if (!compiled) return true;
  const evaluate = (node) => {
    if (node.type === "literal") return node.value;
    if (node.type === "reference") return resolve(node.path);
    if (node.type === "not") return !evaluate(node.value);
    const left = evaluate(node.left);
    if (node.operator === "&&") return Boolean(left && evaluate(node.right));
    if (node.operator === "||") return Boolean(left || evaluate(node.right));
    const right = evaluate(node.right);
    switch (node.operator) {
      case "==": return left === right;
      case "!=": return left !== right;
      case ">": return left > right;
      case "<": return left < right;
      case ">=": return left >= right;
      case "<=": return left <= right;
      case "IN": return Array.isArray(right) && right.includes(left);
      default: return false;
    }
  };
  return Boolean(evaluate(compiled.ast));
}
