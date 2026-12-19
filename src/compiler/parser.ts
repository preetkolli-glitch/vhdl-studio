import {
  ArchitectureUnit,
  AssocElem,
  Choice,
  ConcurrentStmt,
  ContextItem,
  Declaration,
  DesignFile,
  DesignUnit,
  DiscreteRange,
  EntityUnit,
  Expr,
  InterfaceDecl,
  PackageBodyUnit,
  PackageUnit,
  SequentialStmt,
  TypeRef,
} from './ast';
import { Token, TokenKind, tokenize } from './lexer';
import { Diagnostic, mergeSpans, SourceSpan } from './types';

const TIME_UNITS = new Set(['fs', 'ps', 'ns', 'us', 'ms', 'sec', 'min', 'hr']);

const LOGICAL_OPS = new Set(['and', 'or', 'nand', 'nor', 'xor', 'xnor']);
const SHIFT_OPS = new Set(['sll', 'srl', 'sla', 'sra', 'rol', 'ror']);

export function parseVhdl(source: string): {
  ast: DesignFile;
  diagnostics: Diagnostic[];
} {
  const { tokens, diagnostics } = tokenize(source);
  const parser = new Parser(tokens, diagnostics);
  const ast = parser.parseDesignFile();
  return { ast, diagnostics };
}

class Parser {
  private pos = 0;
  private readonly closeParen = new Map<number, number>();

  constructor(
    private readonly tokens: Token[],
    private readonly diagnostics: Diagnostic[]
  ) {
    // Precompute matching ')' indices in O(N) so paren lookahead never degrades to O(N^2)
    const stack: number[] = [];
    for (let idx = 0; idx < tokens.length; idx++) {
      const k = tokens[idx].kind;
      if (k === 'lparen') stack.push(idx);
      else if (k === 'rparen' && stack.length > 0) {
        const openIdx = stack.pop()!;
        this.closeParen.set(openIdx, idx);
      }
    }
  }

  private peek(offset = 0): Token {
    const idx = Math.min(this.pos + offset, this.tokens.length - 1);
    return this.tokens[idx];
  }

  private prev(): Token {
    return this.tokens[Math.max(0, this.pos - 1)];
  }

  private advance(): Token {
    const tok = this.peek();
    if (tok.kind !== 'eof') {
      this.pos++;
    }
    return tok;
  }

  private isAtEnd(): boolean {
    return this.peek().kind === 'eof';
  }

  private check(kind: TokenKind, lower?: string): boolean {
    const tok = this.peek();
    if (tok.kind !== kind) return false;
    if (lower !== undefined && tok.lower !== lower) return false;
    return true;
  }

  private checkKw(kw: string): boolean {
    return this.check('keyword', kw);
  }

  private match(kind: TokenKind, lower?: string): boolean {
    if (this.check(kind, lower)) {
      this.advance();
      return true;
    }
    return false;
  }

  private matchKw(kw: string): boolean {
    return this.match('keyword', kw);
  }

  private addError(
    code: string,
    message: string,
    span: SourceSpan,
    hint?: string,
    fix?: Diagnostic['fix']
  ): void {
    // Avoid spamming duplicate errors at the exact same offset
    const last = this.diagnostics[this.diagnostics.length - 1];
    if (last && last.span.offset === span.offset && last.code === code) {
      return;
    }
    this.diagnostics.push({
      severity: 'error',
      code,
      message,
      hint,
      span,
      fix,
    });
  }

  private addWarning(
    code: string,
    message: string,
    span: SourceSpan,
    hint?: string,
    fix?: Diagnostic['fix']
  ): void {
    this.diagnostics.push({
      severity: 'warning',
      code,
      message,
      hint,
      span,
      fix,
    });
  }

  private expect(
    kind: TokenKind,
    lower: string | undefined,
    code: string,
    message: string,
    hint?: string
  ): Token {
    if (this.check(kind, lower)) {
      return this.advance();
    }
    const tok = this.peek();
    this.addError(code, message, tok.span, hint);
    return tok;
  }

  private expectSemi(contextMsg: string): void {
    if (this.match('semi')) return;
    const prevTok = this.prev();
    const cur = this.peek();
    const fixSpan: SourceSpan = {
      line: prevTok.span.endLine,
      col: prevTok.span.endCol,
      endLine: prevTok.span.endLine,
      endCol: prevTok.span.endCol,
      offset: prevTok.span.offset + prevTok.span.length,
      length: 0,
    };
    this.addError(
      'SYN001',
      `Missing ';' ${contextMsg} (found '${cur.lexeme || 'end of file'}').`,
      cur.span,
      'Every declaration and statement in VHDL must end with a semicolon (;).',
      {
        title: "Insert missing ';'",
        replacement: ';',
        span: fixSpan,
      }
    );
  }

  private expectIdent(contextMsg: string): Token {
    if (this.check('ident')) {
      return this.advance();
    }
    const tok = this.peek();
    this.addError(
      'SYN002',
      `Expected identifier ${contextMsg}, found '${tok.lexeme || 'EOF'}'.`,
      tok.span,
      tok.kind === 'keyword'
        ? `'${tok.lexeme}' is a reserved VHDL keyword and cannot be used as a signal or entity name.`
        : 'Identifiers in VHDL start with a letter and can contain letters, digits, and underscores.'
    );
    return tok;
  }

  private syncToStatementEnd(): void {
    const startPos = this.pos;
    while (!this.isAtEnd()) {
      if (this.match('semi')) return;
      if (
        this.pos > startPos &&
        (this.checkKw('end') ||
          this.checkKw('begin') ||
          this.checkKw('entity') ||
          this.checkKw('architecture') ||
          this.checkKw('package') ||
          this.checkKw('else') ||
          this.checkKw('elsif') ||
          this.checkKw('when'))
      ) {
        return;
      }
      this.advance();
    }
  }

  public parseDesignFile(): DesignFile {
    const units: DesignUnit[] = [];
    let pendingContext: ContextItem[] = [];

    while (!this.isAtEnd()) {
      const loopPos = this.pos;
      if (this.checkKw('library') || this.checkKw('use')) {
        pendingContext.push(this.parseContextItem());
        if (this.pos === loopPos) this.advance();
        continue;
      }
      if (this.checkKw('entity')) {
        units.push(this.parseEntity(pendingContext));
        pendingContext = [];
        if (this.pos === loopPos) this.advance();
        continue;
      }
      if (this.checkKw('architecture')) {
        units.push(this.parseArchitecture(pendingContext));
        pendingContext = [];
        if (this.pos === loopPos) this.advance();
        continue;
      }
      if (this.checkKw('package')) {
        if (this.peek(1).kind === 'keyword' && this.peek(1).lower === 'body') {
          units.push(this.parsePackageBody(pendingContext));
        } else {
          units.push(this.parsePackage(pendingContext));
        }
        pendingContext = [];
        if (this.pos === loopPos) this.advance();
        continue;
      }

      const tok = this.peek();
      this.addError(
        'SYN003',
        `Unexpected '${tok.lexeme}' at top level of VHDL file.`,
        tok.span,
        'Top-level VHDL items must be "library", "use", "entity", "architecture", or "package".'
      );
      this.advance();
    }

    return { units };
  }

  private parseContextItem(): ContextItem {
    const start = this.peek();
    if (this.matchKw('library')) {
      const names: string[] = [];
      do {
        const id = this.expectIdent('for library name');
        if (id.kind === 'ident') names.push(id.lower);
      } while (this.match('comma'));
      this.expectSemi('after library clause');
      return {
        kind: 'library',
        names,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    this.expect('keyword', 'use', 'SYN004', "Expected 'use'");
    const items: { lib: string; pkg: string; item: string; span: SourceSpan }[] = [];
    do {
      const itemStart = this.peek();
      const libTok = this.expectIdent('for library name in use clause');
      this.expect('dot', undefined, 'SYN005', "Expected '.' after library name in use clause.");
      const pkgTok = this.expectIdent('for package name in use clause');
      let itemName = 'all';
      if (this.match('dot')) {
        if (this.matchKw('all')) {
          itemName = 'all';
        } else if (this.check('string')) {
          itemName = `"${this.advance().lexeme}"`;
        } else {
          const itemTok = this.expectIdent('for package item in use clause');
          itemName = itemTok.lower;
        }
      } else {
        this.addError(
          'SYN006',
          "Incomplete 'use' clause — expected '.all' or '.<item>'.",
          this.peek().span,
          'Example: use ieee.std_logic_1164.all;'
        );
      }
      items.push({
        lib: libTok.lower,
        pkg: pkgTok.lower,
        item: itemName,
        span: mergeSpans(itemStart.span, this.prev().span),
      });
    } while (this.match('comma'));

    this.expectSemi('after use clause');
    return {
      kind: 'use',
      items,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parseEntity(context: ContextItem[]): EntityUnit {
    const start = this.expect('keyword', 'entity', 'SYN007', "Expected 'entity'");
    const nameTok = this.expectIdent('for entity name');
    this.expect('keyword', 'is', 'SYN008', `Expected 'is' after entity name '${nameTok.lexeme}'.`, `Write: entity ${nameTok.lexeme} is`);

    let generics: InterfaceDecl[] = [];
    let ports: InterfaceDecl[] = [];
    let hasGeneric = false;
    let hasPort = false;
    const decls: Declaration[] = [];

    if (this.checkKw('generic')) {
      hasGeneric = true;
      generics = this.parseInterfaceClause('generic');
    }
    if (this.checkKw('port')) {
      hasPort = true;
      ports = this.parseInterfaceClause('port');
    }

    while (!this.isAtEnd() && !this.checkKw('end') && !this.checkKw('begin')) {
      const loopPos = this.pos;
      if (this.checkKw('generic') && !hasGeneric) {
        if (hasPort) {
          this.addError('SYN012', "'generic' clause must appear before 'port' clause in entity.", this.peek().span);
        }
        hasGeneric = true;
        generics = this.parseInterfaceClause('generic');
      } else if (this.checkKw('port') && !hasPort) {
        hasPort = true;
        ports = this.parseInterfaceClause('port');
      } else {
        const decl = this.parseDeclaration();
        if (decl) {
          decls.push(decl);
        } else if (this.pos === loopPos) {
          const bad = this.peek();
          this.addError(
            'SYN012',
            `Unexpected '${bad.lexeme}' in entity declaration.`,
            bad.span,
            "Only generic/port clauses and declarations belong inside an entity before 'end entity'."
          );
          this.syncToStatementEnd();
        }
      }
      if (this.pos === loopPos) this.advance();
    }

    if (this.matchKw('begin')) {
      // Optional passive statements inside entity - skip gracefully
      while (!this.isAtEnd() && !this.checkKw('end')) {
        const loopPos = this.pos;
        this.parseConcurrentStmt();
        if (this.pos === loopPos) this.advance();
      }
    }

    this.expect('keyword', 'end', 'SYN009', `Expected 'end entity ${nameTok.lexeme};'`);
    this.matchKw('entity');
    if (this.check('ident')) {
      const endName = this.advance();
      if (endName.lower !== nameTok.lower) {
        this.addWarning(
          'SYN010',
          `Closing name '${endName.lexeme}' does not match entity '${nameTok.lexeme}'.`,
          endName.span,
          `Change '${endName.lexeme}' to '${nameTok.lexeme}'.`
        );
      }
    }
    this.expectSemi('after entity declaration');

    return {
      kind: 'entity',
      name: nameTok.lexeme,
      context,
      generics,
      ports,
      decls,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parseInterfaceClause(clauseKind: 'port' | 'generic'): InterfaceDecl[] {
    this.advance(); // consume 'port' or 'generic'
    this.expect('lparen', undefined, 'SYN011', `Expected '(' after '${clauseKind}'.`);
    const list: InterfaceDecl[] = [];

    while (!this.isAtEnd() && !this.check('rparen')) {
      if (
        this.checkKw('end') ||
        this.checkKw('begin') ||
        this.checkKw('architecture') ||
        this.checkKw('entity') ||
        (clauseKind === 'generic' && this.checkKw('port'))
      ) {
        break;
      }
      const loopPos = this.pos;
      const itemStart = this.peek();
      let objectClass: 'signal' | 'constant' | 'variable' =
        clauseKind === 'generic' ? 'constant' : 'signal';
      if (this.matchKw('signal')) objectClass = 'signal';
      else if (this.matchKw('constant')) objectClass = 'constant';
      else if (this.matchKw('variable')) objectClass = 'variable';

      const names: string[] = [];
      do {
        const id = this.expectIdent(`in ${clauseKind} list`);
        if (id.kind === 'ident') names.push(id.lexeme);
      } while (this.match('comma'));

      this.expect('colon', undefined, 'SYN012', `Expected ':' after ${clauseKind} name(s).`);

      let mode: 'in' | 'out' | 'inout' | 'buffer' = 'in';
      if (this.matchKw('in')) mode = 'in';
      else if (this.matchKw('out')) mode = 'out';
      else if (this.matchKw('inout')) mode = 'inout';
      else if (this.matchKw('buffer')) mode = 'buffer';
      else if (this.matchKw('linkage')) mode = 'in';

      const typeRef = this.parseTypeRef();
      let defaultExpr: Expr | undefined;
      if (this.match('assign_var')) {
        defaultExpr = this.parseExpr();
      } else if (this.check('eq')) {
        const eqTok = this.advance();
        this.addError(
          'SYN013',
          "Use ':=' for default value in port/generic declaration, not '='.",
          eqTok.span,
          'In VHDL declarations, initial/default values use ":=".',
          { title: "Replace '=' with ':='", replacement: ':=', span: eqTok.span }
        );
        defaultExpr = this.parseExpr();
      }

      list.push({
        names,
        objectClass,
        mode,
        typeRef,
        defaultExpr,
        span: mergeSpans(itemStart.span, this.prev().span),
      });

      if (this.check('semi')) {
        const semiTok = this.advance();
        if (this.check('rparen')) {
          this.addError(
            'SYN014',
            `Unexpected trailing ';' before ')' in ${clauseKind} list.`,
            semiTok.span,
            `The last ${clauseKind} entry inside '(' ... ')' must NOT have a semicolon before ')'.`,
            {
              title: 'Remove trailing semicolon',
              replacement: '',
              span: semiTok.span,
            }
          );
          break;
        }
      } else if (!this.check('rparen')) {
        const cur = this.peek();
        this.addError(
          'SYN015',
          `Expected ';' or ')' after ${clauseKind} item, found '${cur.lexeme}'.`,
          cur.span,
          `Separate ${clauseKind} entries with ';', and omit ';' on the very last entry.`
        );
        if (this.pos === loopPos) this.advance();
      }
      if (this.pos === loopPos) this.advance();
    }

    this.expect('rparen', undefined, 'SYN016', `Expected ')' to close ${clauseKind} list.`);
    this.expectSemi(`after ${clauseKind} (...)`);
    return list;
  }

  private parseArchitecture(context: ContextItem[]): ArchitectureUnit {
    const start = this.expect('keyword', 'architecture', 'SYN017', "Expected 'architecture'");
    const archName = this.expectIdent('for architecture name');
    this.expect('keyword', 'of', 'SYN018', `Expected 'of' after architecture name '${archName.lexeme}'.`);
    const entityName = this.expectIdent('for entity name');
    this.expect('keyword', 'is', 'SYN019', `Expected 'is' after entity name '${entityName.lexeme}'.`);

    const decls: Declaration[] = [];
    while (!this.isAtEnd() && !this.checkKw('begin') && !this.checkKw('end')) {
      const loopPos = this.pos;
      const decl = this.parseDeclaration();
      if (decl) decls.push(decl);
      else if (this.pos === loopPos) {
        const bad = this.peek();
        this.addError(
          'SYN020',
          `Unexpected '${bad.lexeme}' in architecture declarative region (before 'begin').`,
          bad.span,
          "Only declarations (signal, constant, type, component, function) go before 'begin'. Concurrent statements go after 'begin'."
        );
        this.syncToStatementEnd();
      }
      if (this.pos === loopPos) this.advance();
    }

    this.expect('keyword', 'begin', 'SYN021', "Expected 'begin' in architecture body.");
    const statements: ConcurrentStmt[] = [];
    while (!this.isAtEnd() && !this.checkKw('end')) {
      const loopPos = this.pos;
      const stmt = this.parseConcurrentStmt();
      if (stmt) statements.push(stmt);
      if (this.pos === loopPos) this.advance();
    }

    this.expect('keyword', 'end', 'SYN022', `Expected 'end architecture ${archName.lexeme};'`);
    this.matchKw('architecture');
    if (this.check('ident')) {
      const endName = this.advance();
      if (endName.lower !== archName.lower) {
        this.addWarning(
          'SYN023',
          `Closing name '${endName.lexeme}' does not match architecture '${archName.lexeme}'.`,
          endName.span,
          `Use '${archName.lexeme}' here.`
        );
      }
    }
    this.expectSemi('after architecture');

    return {
      kind: 'architecture',
      name: archName.lexeme,
      entityName: entityName.lexeme,
      context,
      decls,
      statements,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parsePackage(context: ContextItem[]): PackageUnit {
    const start = this.expect('keyword', 'package', 'SYN024', "Expected 'package'");
    const name = this.expectIdent('for package name');
    this.expect('keyword', 'is', 'SYN025', "Expected 'is' in package declaration.");

    const decls: Declaration[] = [];
    while (!this.isAtEnd() && !this.checkKw('end')) {
      const loopPos = this.pos;
      const decl = this.parseDeclaration();
      if (decl) decls.push(decl);
      else if (this.pos === loopPos) {
        this.addError('SYN026', `Unexpected '${this.peek().lexeme}' in package declaration.`, this.peek().span);
        this.syncToStatementEnd();
      }
      if (this.pos === loopPos) this.advance();
    }

    this.expect('keyword', 'end', 'SYN026', "Expected 'end package'");
    this.matchKw('package');
    if (this.check('ident')) this.advance();
    this.expectSemi('after package declaration');

    return {
      kind: 'package',
      name: name.lexeme,
      context,
      decls,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parsePackageBody(context: ContextItem[]): PackageBodyUnit {
    const start = this.expect('keyword', 'package', 'SYN027', "Expected 'package'");
    this.expect('keyword', 'body', 'SYN028', "Expected 'body'");
    const name = this.expectIdent('for package body name');
    this.expect('keyword', 'is', 'SYN029', "Expected 'is' in package body.");

    const decls: Declaration[] = [];
    while (!this.isAtEnd() && !this.checkKw('end')) {
      const loopPos = this.pos;
      const decl = this.parseDeclaration();
      if (decl) decls.push(decl);
      else if (this.pos === loopPos) {
        this.addError('SYN030', `Unexpected '${this.peek().lexeme}' in package body.`, this.peek().span);
        this.syncToStatementEnd();
      }
      if (this.pos === loopPos) this.advance();
    }

    this.expect('keyword', 'end', 'SYN030', "Expected 'end package body'");
    this.matchKw('package');
    this.matchKw('body');
    if (this.check('ident')) this.advance();
    this.expectSemi('after package body');

    return {
      kind: 'package_body',
      name: name.lexeme,
      context,
      decls,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parseDeclaration(): Declaration | null {
    const start = this.peek();

    if (this.matchKw('signal')) {
      const names = this.parseIdentList('signal name');
      this.expect('colon', undefined, 'SYN031', "Expected ':' in signal declaration.");
      const typeRef = this.parseTypeRef();
      let initExpr: Expr | undefined;
      if (this.match('assign_var')) {
        initExpr = this.parseExpr();
      } else if (this.check('eq')) {
        const eqTok = this.advance();
        this.addError(
          'SYN013',
          "Use ':=' to initialize a signal, not '='.",
          eqTok.span,
          'Example: signal count : integer := 0;',
          { title: "Replace '=' with ':='", replacement: ':=', span: eqTok.span }
        );
        initExpr = this.parseExpr();
      }
      this.expectSemi('after signal declaration');
      return { kind: 'signal', names, typeRef, initExpr, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('constant')) {
      const names = this.parseIdentList('constant name');
      this.expect('colon', undefined, 'SYN032', "Expected ':' in constant declaration.");
      const typeRef = this.parseTypeRef();
      let initExpr: Expr | undefined;
      if (this.match('assign_var')) {
        initExpr = this.parseExpr();
      } else if (this.check('eq')) {
        const eqTok = this.advance();
        this.addError(
          'SYN013',
          "Use ':=' for constant value, not '='.",
          eqTok.span,
          'Example: constant WIDTH : integer := 8;',
          { title: "Replace '=' with ':='", replacement: ':=', span: eqTok.span }
        );
        initExpr = this.parseExpr();
      }
      this.expectSemi('after constant declaration');
      return { kind: 'constant', names, typeRef, initExpr, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.checkKw('shared') || this.checkKw('variable')) {
      const shared = this.matchKw('shared');
      this.expect('keyword', 'variable', 'SYN033', "Expected 'variable'");
      const names = this.parseIdentList('variable name');
      this.expect('colon', undefined, 'SYN034', "Expected ':' in variable declaration.");
      const typeRef = this.parseTypeRef();
      let initExpr: Expr | undefined;
      if (this.match('assign_var')) {
        initExpr = this.parseExpr();
      }
      this.expectSemi('after variable declaration');
      return { kind: 'variable', names, shared, typeRef, initExpr, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('type')) {
      const nameTok = this.expectIdent('for type name');
      this.expect('keyword', 'is', 'SYN035', "Expected 'is' in type declaration.");

      if (this.match('lparen')) {
        const literals: string[] = [];
        do {
          if (this.check('ident')) {
            literals.push(this.advance().lexeme);
          } else if (this.check('char')) {
            literals.push("'" + this.advance().lexeme + "'");
          } else {
            this.addError('SYN036', 'Expected enumeration literal.', this.peek().span);
            break;
          }
        } while (this.match('comma'));
        this.expect('rparen', undefined, 'SYN037', "Expected ')' after enumeration type.");
        this.expectSemi('after type declaration');
        return { kind: 'type_enum', name: nameTok.lexeme, literals, span: mergeSpans(start.span, this.prev().span) };
      }

      if (this.matchKw('range')) {
        const range = this.parseDiscreteRange();
        if (this.matchKw('units')) {
          while (!this.isAtEnd() && !this.checkKw('end')) {
            const uPos = this.pos;
            this.syncToStatementEnd();
            if (this.pos === uPos) this.advance();
          }
          this.expect('keyword', 'end', 'SYN035', "Expected 'end units'");
          this.matchKw('units');
          if (this.check('ident')) this.advance();
          this.expectSemi('after physical type declaration');
          return null;
        }
        this.expectSemi('after range type declaration');
        return { kind: 'type_range', name: nameTok.lexeme, range, span: mergeSpans(start.span, this.prev().span) };
      }

      if (this.matchKw('record')) {
        while (!this.isAtEnd() && !this.checkKw('end')) {
          const rPos = this.pos;
          this.syncToStatementEnd();
          if (this.pos === rPos) this.advance();
        }
        this.expect('keyword', 'end', 'SYN035', "Expected 'end record'");
        this.matchKw('record');
        if (this.check('ident')) this.advance();
        this.expectSemi('after record type declaration');
        return null;
      }

      if (this.matchKw('access') || this.matchKw('file')) {
        this.syncToStatementEnd();
        return null;
      }

      if (this.matchKw('array')) {
        this.expect('lparen', undefined, 'SYN038', "Expected '(' in array type declaration.");
        let indexRange: DiscreteRange | undefined;
        let unconstrainedIndexType: string | undefined;
        if (this.check('ident') && this.peek(1).kind === 'keyword' && this.peek(1).lower === 'range') {
          unconstrainedIndexType = this.advance().lexeme;
          this.advance(); // range
          this.expect('box', undefined, 'SYN039', "Expected '<>' in unconstrained array index.");
        } else {
          indexRange = this.parseDiscreteRange();
        }
        this.expect('rparen', undefined, 'SYN040', "Expected ')' after array index.");
        this.expect('keyword', 'of', 'SYN041', "Expected 'of' after array index.");
        const elementType = this.parseTypeRef();
        this.expectSemi('after array type declaration');
        return {
          kind: 'type_array',
          name: nameTok.lexeme,
          indexRange,
          unconstrainedIndexType,
          elementType,
          span: mergeSpans(start.span, this.prev().span),
        };
      }

      // Skip unrecognized type definition cleanly
      this.syncToStatementEnd();
      return null;
    }

    if (this.matchKw('subtype')) {
      const nameTok = this.expectIdent('for subtype name');
      this.expect('keyword', 'is', 'SYN042', "Expected 'is' in subtype declaration.");
      const typeRef = this.parseTypeRef();
      this.expectSemi('after subtype declaration');
      return { kind: 'subtype', name: nameTok.lexeme, typeRef, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('component')) {
      const nameTok = this.expectIdent('for component name');
      this.matchKw('is');
      let generics: InterfaceDecl[] = [];
      let ports: InterfaceDecl[] = [];
      if (this.checkKw('generic')) generics = this.parseInterfaceClause('generic');
      if (this.checkKw('port')) ports = this.parseInterfaceClause('port');
      this.expect('keyword', 'end', 'SYN043', `Expected 'end component ${nameTok.lexeme};'`);
      this.matchKw('component');
      if (this.check('ident')) this.advance();
      this.expectSemi('after component declaration');
      return {
        kind: 'component',
        name: nameTok.lexeme,
        generics,
        ports,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (this.checkKw('pure') || this.checkKw('impure') || this.checkKw('function')) {
      this.matchKw('pure');
      this.matchKw('impure');
      this.expect('keyword', 'function', 'SYN044', "Expected 'function'");
      const nameTok = this.check('string') ? this.advance() : this.expectIdent('for function name');
      const params: InterfaceDecl[] = [];
      if (this.match('lparen')) {
        while (!this.isAtEnd() && !this.check('rparen')) {
          const pStart = this.peek();
          let objectClass: 'signal' | 'constant' | 'variable' = 'constant';
          if (this.matchKw('signal')) objectClass = 'signal';
          else if (this.matchKw('constant')) objectClass = 'constant';
          else if (this.matchKw('variable')) objectClass = 'variable';
          const names = this.parseIdentList('parameter name');
          this.expect('colon', undefined, 'SYN045', "Expected ':' in function parameter.");
          this.matchKw('in');
          const typeRef = this.parseTypeRef();
          let defaultExpr: Expr | undefined;
          if (this.match('assign_var')) defaultExpr = this.parseExpr();
          params.push({
            names,
            objectClass,
            mode: 'in',
            typeRef,
            defaultExpr,
            span: mergeSpans(pStart.span, this.prev().span),
          });
          if (!this.match('semi')) break;
        }
        this.expect('rparen', undefined, 'SYN046', "Expected ')' after function parameters.");
      }
      this.expect('keyword', 'return', 'SYN047', "Expected 'return' type in function.");
      const returnType = this.parseTypeRef();
      if (this.match('semi')) {
        return {
          kind: 'function',
          name: nameTok.lexeme,
          params,
          returnType,
          isBody: false,
          span: mergeSpans(start.span, this.prev().span),
        };
      }
      this.expect('keyword', 'is', 'SYN048', "Expected 'is' or ';' in function.");
      const decls: Declaration[] = [];
      while (!this.isAtEnd() && !this.checkKw('begin') && !this.checkKw('end')) {
        const loopPos = this.pos;
        const d = this.parseDeclaration();
        if (d) decls.push(d);
        else if (this.pos === loopPos) {
          this.addError('SYN049', `Unexpected '${this.peek().lexeme}' in function declarations.`, this.peek().span);
          this.syncToStatementEnd();
        }
        if (this.pos === loopPos) this.advance();
      }
      this.expect('keyword', 'begin', 'SYN049', "Expected 'begin' in function body.");
      const stmts = this.parseSequentialStmtList();
      this.expect('keyword', 'end', 'SYN050', "Expected 'end function'");
      this.matchKw('function');
      if (this.check('ident') || this.check('string')) this.advance();
      this.expectSemi('after function body');
      return {
        kind: 'function',
        name: nameTok.lexeme,
        params,
        returnType,
        decls,
        stmts,
        isBody: true,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (this.matchKw('procedure')) {
      const nameTok = this.expectIdent('for procedure name');
      const params: InterfaceDecl[] = [];
      if (this.match('lparen')) {
        while (!this.isAtEnd() && !this.check('rparen')) {
          const pStart = this.peek();
          let objectClass: 'signal' | 'constant' | 'variable' = 'variable';
          if (this.matchKw('signal')) objectClass = 'signal';
          else if (this.matchKw('constant')) objectClass = 'constant';
          else if (this.matchKw('variable')) objectClass = 'variable';
          const names = this.parseIdentList('parameter name');
          this.expect('colon', undefined, 'SYN045', "Expected ':' in procedure parameter.");
          let mode: 'in' | 'out' | 'inout' = 'in';
          if (this.matchKw('in')) mode = 'in';
          else if (this.matchKw('out')) mode = 'out';
          else if (this.matchKw('inout')) mode = 'inout';
          const typeRef = this.parseTypeRef();
          params.push({
            names,
            objectClass,
            mode,
            typeRef,
            span: mergeSpans(pStart.span, this.prev().span),
          });
          if (!this.match('semi')) break;
        }
        this.expect('rparen', undefined, 'SYN046', "Expected ')' after procedure parameters.");
      }
      if (this.match('semi')) {
        return {
          kind: 'procedure',
          name: nameTok.lexeme,
          params,
          isBody: false,
          span: mergeSpans(start.span, this.prev().span),
        };
      }
      this.expect('keyword', 'is', 'SYN048', "Expected 'is' in procedure body.");
      const decls: Declaration[] = [];
      while (!this.isAtEnd() && !this.checkKw('begin') && !this.checkKw('end')) {
        const loopPos = this.pos;
        const d = this.parseDeclaration();
        if (d) decls.push(d);
        else if (this.pos === loopPos) {
          this.addError('SYN049', `Unexpected '${this.peek().lexeme}' in procedure declarations.`, this.peek().span);
          this.syncToStatementEnd();
        }
        if (this.pos === loopPos) this.advance();
      }
      this.expect('keyword', 'begin', 'SYN049', "Expected 'begin' in procedure body.");
      const stmts = this.parseSequentialStmtList();
      this.expect('keyword', 'end', 'SYN050', "Expected 'end procedure'");
      this.matchKw('procedure');
      if (this.check('ident')) this.advance();
      this.expectSemi('after procedure body');
      return {
        kind: 'procedure',
        name: nameTok.lexeme,
        params,
        decls,
        stmts,
        isBody: true,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    // Ignore alias/attribute/file declarations gracefully if encountered
    if (this.matchKw('alias') || this.matchKw('attribute') || this.matchKw('file')) {
      this.syncToStatementEnd();
      return null;
    }

    return null;
  }

  private parseIdentList(context: string): string[] {
    const names: string[] = [];
    do {
      const id = this.expectIdent(`for ${context}`);
      if (id.kind === 'ident') names.push(id.lexeme);
    } while (this.match('comma'));
    return names;
  }

  private parseTypeRef(): TypeRef {
    const start = this.peek();
    let nameTok = this.expectIdent('for type name');
    let name = nameTok.lexeme;
    // Support qualified library/package type name like ieee.std_logic_1164.std_logic
    while (this.match('dot')) {
      const part = this.expectIdent('after "." in type name');
      name += '.' + part.lexeme;
    }
    let range: DiscreteRange | undefined;
    if (this.match('lparen')) {
      // Check for (0 to 3) or (3 downto 0)
      range = this.parseDiscreteRange();
      this.expect('rparen', undefined, 'SYN051', "Expected ')' after vector range.", 'Example: std_logic_vector(3 downto 0)');
    } else if (this.matchKw('range')) {
      range = this.parseDiscreteRange();
    }
    return {
      name,
      range,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parseDiscreteRange(): DiscreteRange {
    const start = this.peek();
    const left = this.parseSimpleExpr();
    if (
      left.kind === 'attribute' &&
      (left.attr === 'range' || left.attr === 'reverse_range') &&
      !this.checkKw('to') &&
      !this.checkKw('downto')
    ) {
      return {
        kind: 'attr',
        target: left.target,
        reverse: left.attr === 'reverse_range',
        arg: left.arg,
        span: left.span,
      };
    }
    let dir: 'to' | 'downto' = 'downto';
    if (this.matchKw('downto')) dir = 'downto';
    else if (this.matchKw('to')) dir = 'to';
    else {
      this.addError(
        'SYN052',
        "Expected 'downto' or 'to' in range specification.",
        this.peek().span,
        'Example: (3 downto 0) or (0 to 3).'
      );
      if (
        this.check('rparen') ||
        this.check('semi') ||
        this.check('arrow') ||
        this.checkKw('loop') ||
        this.checkKw('generate')
      ) {
        return {
          kind: 'bounds',
          left,
          dir: 'downto',
          right: left,
          span: mergeSpans(start.span, this.prev().span),
        };
      }
    }
    const right = this.parseSimpleExpr();
    return {
      kind: 'bounds',
      left,
      dir,
      right,
      span: mergeSpans(start.span, this.prev().span),
    };
  }

  private parseConcurrentStmt(): ConcurrentStmt | null {
    const start = this.peek();
    let label: string | undefined;

    if (this.check('ident') && this.peek(1).kind === 'colon') {
      label = this.advance().lexeme;
      this.advance(); // consume ':'
    }

    if (this.checkKw('process')) {
      return this.parseProcessStmt(label, start.span);
    }

    if (this.checkKw('with')) {
      return this.parseSelectedAssign(label, start.span);
    }

    if (this.checkKw('assert')) {
      this.advance();
      const cond = this.parseExpr();
      let report: Expr | undefined;
      let severity: Expr | undefined;
      if (this.matchKw('report')) report = this.parseExpr();
      if (this.matchKw('severity')) severity = this.parseExpr();
      this.expectSemi('after concurrent assert');
      return {
        kind: 'concurrent_assert',
        label,
        cond,
        report,
        severity,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (label !== undefined && this.matchKw('for')) {
      const paramTok = this.expectIdent('for generate loop variable');
      this.expect('keyword', 'in', 'SYN053', "Expected 'in' in for-generate statement.");
      const range = this.parseDiscreteRange();
      this.expect('keyword', 'generate', 'SYN054', "Expected 'generate'");
      const decls: Declaration[] = [];
      if (!this.checkKw('begin')) {
        while (!this.isAtEnd() && !this.checkKw('begin') && !this.checkKw('end')) {
          // peek if it looks like a declaration
          if (
            this.checkKw('signal') ||
            this.checkKw('constant') ||
            this.checkKw('type') ||
            this.checkKw('subtype') ||
            this.checkKw('component')
          ) {
            const d = this.parseDeclaration();
            if (d) decls.push(d);
          } else {
            break;
          }
        }
      }
      this.matchKw('begin');
      const stmts: ConcurrentStmt[] = [];
      while (!this.isAtEnd() && !this.checkKw('end')) {
        const loopPos = this.pos;
        const s = this.parseConcurrentStmt();
        if (s) stmts.push(s);
        if (this.pos === loopPos) this.advance();
      }
      this.expect('keyword', 'end', 'SYN055', "Expected 'end generate'");
      this.expect('keyword', 'generate', 'SYN056', "Expected 'generate'");
      if (this.check('ident')) this.advance();
      this.expectSemi('after for-generate');
      return {
        kind: 'for_generate',
        label,
        param: paramTok.lexeme,
        range,
        decls,
        stmts,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (label !== undefined && this.matchKw('if')) {
      const cond = this.parseExpr();
      this.expect('keyword', 'generate', 'SYN057', "Expected 'generate' after condition.");
      const decls: Declaration[] = [];
      while (
        !this.isAtEnd() &&
        (this.checkKw('signal') ||
          this.checkKw('constant') ||
          this.checkKw('type') ||
          this.checkKw('subtype') ||
          this.checkKw('component'))
      ) {
        const d = this.parseDeclaration();
        if (d) decls.push(d);
      }
      this.matchKw('begin');
      const stmts: ConcurrentStmt[] = [];
      while (!this.isAtEnd() && !this.checkKw('end')) {
        const loopPos = this.pos;
        const s = this.parseConcurrentStmt();
        if (s) stmts.push(s);
        if (this.pos === loopPos) this.advance();
      }
      this.expect('keyword', 'end', 'SYN058', "Expected 'end generate'");
      this.expect('keyword', 'generate', 'SYN059', "Expected 'generate'");
      if (this.check('ident')) this.advance();
      this.expectSemi('after if-generate');
      return {
        kind: 'if_generate',
        label,
        cond,
        decls,
        stmts,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    // Component or Entity instantiation: label : [component | entity] name ... generic/port map
    if (
      label !== undefined &&
      (this.checkKw('entity') ||
        this.checkKw('component') ||
        (this.check('ident') &&
          (this.peek(1).lower === 'port' || this.peek(1).lower === 'generic')))
    ) {
      let instKind: 'component' | 'entity' = 'component';
      if (this.matchKw('entity')) {
        instKind = 'entity';
      } else {
        this.matchKw('component');
      }
      let targetTok = this.expectIdent('for component or entity name');
      let targetName = targetTok.lexeme;
      if (this.match('dot')) {
        const entTok = this.expectIdent('for entity name after library');
        targetName = targetName + '.' + entTok.lexeme;
      }
      let archName: string | undefined;
      if (instKind === 'entity' && this.match('lparen')) {
        const archTok = this.expectIdent('for architecture name');
        archName = archTok.lexeme;
        this.expect('rparen', undefined, 'SYN060', "Expected ')' after architecture name.");
      }

      let genericMap: AssocElem[] = [];
      let portMap: AssocElem[] = [];
      if (this.matchKw('generic')) {
        this.expect('keyword', 'map', 'SYN061', "Expected 'map' after 'generic'.");
        genericMap = this.parseAssocList();
      }
      if (this.matchKw('port')) {
        this.expect('keyword', 'map', 'SYN062', "Expected 'map' after 'port'.");
        portMap = this.parseAssocList();
      }
      this.expectSemi('after component instantiation');
      return {
        kind: 'component_inst',
        label,
        instKind,
        targetName,
        archName,
        genericMap,
        portMap,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    // Concurrent signal assignment or conditional assignment (or beginner mistake `y = ...`)
    const target = this.parseTargetOrCall();
    if (!target) {
      const bad = this.peek();
      this.addError(
        'SYN063',
        `Unexpected '${bad.lexeme || 'token'}' in architecture statement section.`,
        bad.span,
        'Concurrent statements include signal assignments (y <= a and b;), process blocks, with-select, and component port maps.'
      );
      this.syncToStatementEnd();
      return null;
    }

    if (this.match('lte')) {
      return this.parseConcurrentRhs(label, target, start.span);
    }

    if (this.check('eq')) {
      const eqTok = this.advance();
      this.addError(
        'SYN064',
        "Use '<=' to assign a signal, not '='.",
        eqTok.span,
        'In VHDL, "<=" is signal assignment and "=" is equality comparison.',
        { title: "Change '=' to '<='", replacement: '<=', span: eqTok.span }
      );
      return this.parseConcurrentRhs(label, target, start.span);
    }

    if (this.check('assign_var')) {
      const varTok = this.advance();
      this.addError(
        'SYN065',
        "Signals use '<=', not ':=' (which is only for variables inside a process).",
        varTok.span,
        'Replace ":=" with "<=" for concurrent signal assignments.',
        { title: "Change ':=' to '<='", replacement: '<=', span: varTok.span }
      );
      return this.parseConcurrentRhs(label, target, start.span);
    }

    if (target.kind === 'call_or_index' || target.kind === 'ident' || target.kind === 'selected') {
      if (this.match('semi')) {
        const procTarget = target.kind === 'call_or_index' ? target.target : target;
        return {
          kind: 'concurrent_proc_call',
          label,
          name: this.exprToQualifiedName(procTarget),
          args: target.kind === 'call_or_index' ? target.args : [],
          span: mergeSpans(start.span, this.prev().span),
        };
      }
    }

    this.addError(
      'SYN066',
      `Expected '<=' after signal target (found '${this.peek().lexeme || 'EOF'}').`,
      this.peek().span,
      'Assign signals using: signal_name <= expression;'
    );
    this.syncToStatementEnd();
    return null;
  }

  private parseConcurrentRhs(
    label: string | undefined,
    target: Expr,
    startSpan: SourceSpan
  ): ConcurrentStmt {
    const { delayMode, reject } = this.parseDelayMechanism();
    const firstWaveforms = this.parseWaveforms(false);
    if (this.matchKw('when')) {
      const branches: { waveforms: { value: Expr; after?: Expr }[]; cond: Expr }[] = [];
      const firstCond = this.parseExpr();
      branches.push({ waveforms: firstWaveforms, cond: firstCond });
      let elseWaveforms: { value: Expr; after?: Expr }[] | undefined;

      while (this.matchKw('else')) {
        const wf = this.parseWaveforms(false);
        if (this.matchKw('when')) {
          const cond = this.parseExpr();
          branches.push({ waveforms: wf, cond });
        } else {
          elseWaveforms = wf;
          break;
        }
      }
      this.expectSemi('after conditional signal assignment');
      return {
        kind: 'conditional_assign',
        label,
        target,
        branches,
        elseWaveforms,
        span: mergeSpans(startSpan, this.prev().span),
      };
    }

    while (this.match('comma')) {
      firstWaveforms.push(...this.parseWaveforms(false));
    }

    this.expectSemi('after signal assignment');
    return {
      kind: 'concurrent_assign',
      label,
      target,
      delayMode,
      reject,
      waveforms: firstWaveforms,
      span: mergeSpans(startSpan, this.prev().span),
    };
  }

  private parseSelectedAssign(label: string | undefined, startSpan: SourceSpan): ConcurrentStmt {
    this.expect('keyword', 'with', 'SYN067', "Expected 'with'");
    const selector = this.parseExpr();
    this.expect('keyword', 'select', 'SYN068', "Expected 'select' in 'with ... select' statement.");
    const target = this.parseTargetOrCall();
    if (!target) {
      this.addError('SYN069', 'Expected target signal before "<=" in with-select.', this.peek().span);
      this.syncToStatementEnd();
      return {
        kind: 'selected_assign',
        label,
        selector,
        target: { kind: 'ident', name: '_err', span: startSpan },
        options: [],
        span: mergeSpans(startSpan, this.prev().span),
      };
    }
    this.expect('lte', undefined, 'SYN070', "Expected '<=' in 'with ... select' assignment.");

    const options: { waveforms: { value: Expr; after?: Expr }[]; choices: Choice[] }[] = [];
    do {
      const waveforms = this.parseWaveforms();
      this.expect('keyword', 'when', 'SYN071', "Expected 'when' in 'with ... select' branch.");
      const choices = this.parseChoices();
      options.push({ waveforms, choices });
    } while (this.match('comma'));

    this.expectSemi("after 'with ... select' statement");
    return {
      kind: 'selected_assign',
      label,
      selector,
      target,
      options,
      span: mergeSpans(startSpan, this.prev().span),
    };
  }

  private parseProcessStmt(label: string | undefined, startSpan: SourceSpan): ConcurrentStmt {
    this.expect('keyword', 'process', 'SYN072', "Expected 'process'");
    let sensitivity: string[] | 'all' | null = null;

    if (this.match('lparen')) {
      if (this.matchKw('all')) {
        sensitivity = 'all';
      } else {
        const list: string[] = [];
        while (!this.isAtEnd() && !this.check('rparen')) {
          const loopPos = this.pos;
          const sig = this.expectIdent('in process sensitivity list');
          let name = sig.kind === 'ident' ? sig.lexeme : '';
          while (this.match('dot')) {
            if (this.check('ident')) this.advance();
          }
          // Allow indexed/record slice in sensitivity list, take base name
          if (this.match('lparen')) {
            let depth = 1;
            while (!this.isAtEnd() && depth > 0) {
              if (this.match('lparen')) depth++;
              else if (this.match('rparen')) depth--;
              else this.advance();
            }
          }
          if (name) list.push(name);
          if (!this.match('comma')) break;
          if (this.pos === loopPos) this.advance();
        }
        if (list.length === 0) {
          this.addError('SYN073', 'Process sensitivity list cannot be empty.', this.peek().span, 'List read signals like process(a, b), use process(all), or omit ().');
        }
        sensitivity = list;
      }
      this.expect('rparen', undefined, 'SYN073', "Expected ')' after process sensitivity list.");
    }

    this.matchKw('is');
    const decls: Declaration[] = [];
    while (!this.isAtEnd() && !this.checkKw('begin') && !this.checkKw('end')) {
      const loopPos = this.pos;
      const d = this.parseDeclaration();
      if (d) decls.push(d);
      else if (this.pos === loopPos) {
        const bad = this.peek();
        this.addError(
          'SYN074',
          `Unexpected '${bad.lexeme}' before 'begin' in process.`,
          bad.span,
          "Only variable/constant/type declarations belong between 'process' and 'begin'. Put 'if', 'case', and assignments after 'begin'."
        );
        this.syncToStatementEnd();
      }
      if (this.pos === loopPos) this.advance();
    }

    this.expect('keyword', 'begin', 'SYN075', "Expected 'begin' in process.");
    const stmts = this.parseSequentialStmtList();
    this.expect('keyword', 'end', 'SYN076', "Expected 'end process;'");
    this.expect('keyword', 'process', 'SYN077', "Expected 'process' after 'end'.");
    if (this.check('ident')) this.advance();
    this.expectSemi('after process');

    return {
      kind: 'process',
      label,
      sensitivity,
      decls,
      stmts,
      span: mergeSpans(startSpan, this.prev().span),
    };
  }

  private parseSequentialStmtList(): SequentialStmt[] {
    const stmts: SequentialStmt[] = [];
    while (
      !this.isAtEnd() &&
      !this.checkKw('end') &&
      !this.checkKw('else') &&
      !this.checkKw('elsif') &&
      !this.checkKw('when')
    ) {
      const loopPos = this.pos;
      const s = this.parseSequentialStmt();
      if (s) stmts.push(s);
      if (this.pos === loopPos) this.advance();
    }
    return stmts;
  }

  private parseSequentialStmt(): SequentialStmt | null {
    const start = this.peek();
    let label: string | undefined;
    if (this.check('ident') && this.peek(1).kind === 'colon') {
      label = this.advance().lexeme;
      this.advance();
    }

    if (this.matchKw('if')) {
      const branches: { cond: Expr; stmts: SequentialStmt[] }[] = [];
      const firstCond = this.parseExpr();
      this.expect('keyword', 'then', 'SYN078', "Expected 'then' after 'if' condition.", 'Write: if condition then ... end if;');
      const firstStmts = this.parseSequentialStmtList();
      branches.push({ cond: firstCond, stmts: firstStmts });

      while (this.matchKw('elsif')) {
        const cond = this.parseExpr();
        this.expect('keyword', 'then', 'SYN079', "Expected 'then' after 'elsif' condition.");
        const stmts = this.parseSequentialStmtList();
        branches.push({ cond, stmts });
      }

      let elseStmts: SequentialStmt[] | undefined;
      if (this.matchKw('else')) {
        elseStmts = this.parseSequentialStmtList();
      }

      this.expect('keyword', 'end', 'SYN080', "Expected 'end if;'");
      this.expect('keyword', 'if', 'SYN081', "Expected 'if' after 'end'.");
      if (this.check('ident')) this.advance();
      this.expectSemi('after end if');

      return { kind: 'if', branches, elseStmts, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('case')) {
      const expr = this.parseExpr();
      this.expect('keyword', 'is', 'SYN082', "Expected 'is' after 'case' expression.");
      const whens: { choices: Choice[]; stmts: SequentialStmt[] }[] = [];
      while (this.matchKw('when')) {
        const choices = this.parseChoices();
        this.expect('arrow', undefined, 'SYN083', "Expected '=>' after 'when' choice.", 'Example: when "00" =>');
        const stmts = this.parseSequentialStmtList();
        whens.push({ choices, stmts });
      }
      this.expect('keyword', 'end', 'SYN084', "Expected 'end case;'");
      this.expect('keyword', 'case', 'SYN085', "Expected 'case' after 'end'.");
      if (this.check('ident')) this.advance();
      this.expectSemi('after end case');
      return { kind: 'case', expr, whens, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('for')) {
      const param = this.expectIdent('for loop variable').lexeme;
      this.expect('keyword', 'in', 'SYN086', "Expected 'in' in for loop.");
      const range = this.parseDiscreteRange();
      this.expect('keyword', 'loop', 'SYN087', "Expected 'loop'");
      const stmts = this.parseSequentialStmtList();
      this.expect('keyword', 'end', 'SYN088', "Expected 'end loop;'");
      this.expect('keyword', 'loop', 'SYN089', "Expected 'loop' after 'end'.");
      if (this.check('ident')) this.advance();
      this.expectSemi('after end loop');
      return { kind: 'for_loop', label, param, range, stmts, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('while')) {
      const cond = this.parseExpr();
      this.expect('keyword', 'loop', 'SYN090', "Expected 'loop'");
      const stmts = this.parseSequentialStmtList();
      this.expect('keyword', 'end', 'SYN088', "Expected 'end loop;'");
      this.expect('keyword', 'loop', 'SYN089', "Expected 'loop' after 'end'.");
      if (this.check('ident')) this.advance();
      this.expectSemi('after end loop');
      return { kind: 'while_loop', label, cond, stmts, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('loop')) {
      const stmts = this.parseSequentialStmtList();
      this.expect('keyword', 'end', 'SYN088', "Expected 'end loop;'");
      this.expect('keyword', 'loop', 'SYN089', "Expected 'loop' after 'end'.");
      if (this.check('ident')) this.advance();
      this.expectSemi('after end loop');
      return { kind: 'loop', label, stmts, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('wait')) {
      let on: string[] | undefined;
      let until: Expr | undefined;
      let forExpr: Expr | undefined;
      if (this.matchKw('on')) {
        on = this.parseIdentList('signal name in wait on');
      }
      if (this.matchKw('until')) {
        until = this.parseExpr();
      }
      if (this.matchKw('for')) {
        forExpr = this.parseExpr();
      }
      this.expectSemi('after wait statement');
      return { kind: 'wait', on, until, forExpr, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('assert')) {
      const cond = this.parseExpr();
      let report: Expr | undefined;
      let severity: Expr | undefined;
      if (this.matchKw('report')) report = this.parseExpr();
      if (this.matchKw('severity')) severity = this.parseExpr();
      this.expectSemi('after assert statement');
      return { kind: 'assert', cond, report, severity, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('report')) {
      const report = this.parseExpr();
      let severity: Expr | undefined;
      if (this.matchKw('severity')) severity = this.parseExpr();
      this.expectSemi('after report statement');
      return { kind: 'report', report, severity, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('next')) {
      let nextLabel: string | undefined;
      if (this.check('ident')) nextLabel = this.advance().lexeme;
      let cond: Expr | undefined;
      if (this.matchKw('when')) cond = this.parseExpr();
      this.expectSemi('after next statement');
      return { kind: 'next', label: nextLabel, cond, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('exit')) {
      let exitLabel: string | undefined;
      if (this.check('ident')) exitLabel = this.advance().lexeme;
      let cond: Expr | undefined;
      if (this.matchKw('when')) cond = this.parseExpr();
      this.expectSemi('after exit statement');
      return { kind: 'exit', label: exitLabel, cond, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('return')) {
      let value: Expr | undefined;
      if (!this.check('semi')) value = this.parseExpr();
      this.expectSemi('after return statement');
      return { kind: 'return', value, span: mergeSpans(start.span, this.prev().span) };
    }

    if (this.matchKw('null')) {
      this.expectSemi('after null statement');
      return { kind: 'null', span: mergeSpans(start.span, this.prev().span) };
    }

    const target = this.parseTargetOrCall();
    if (!target) {
      const bad = this.peek();
      this.addError(
        'SYN091',
        `Unexpected '${bad.lexeme || 'token'}' inside process/sequential block.`,
        bad.span
      );
      this.syncToStatementEnd();
      return null;
    }

    if (this.match('lte')) {
      const { delayMode, reject } = this.parseDelayMechanism();
      const waveforms = this.parseWaveforms(true);
      this.expectSemi('after signal assignment');
      return {
        kind: 'signal_assign',
        target,
        delayMode,
        reject,
        waveforms,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (this.match('assign_var')) {
      const value = this.parseExpr();
      this.expectSemi('after variable assignment');
      return {
        kind: 'variable_assign',
        target,
        value,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (this.check('eq')) {
      const eqTok = this.advance();
      this.addError(
        'SYN064',
        "Use '<=' for signals or ':=' for variables, not '='.",
        eqTok.span,
        'In VHDL, "=" is only used for comparisons (like if a = \'1\' then). Use "<=" for signals or ":=" for variables.',
        { title: "Replace '=' with '<='", replacement: '<=', span: eqTok.span }
      );
      const waveforms = this.parseWaveforms(true);
      this.expectSemi('after assignment');
      return {
        kind: 'signal_assign',
        target,
        waveforms,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    if (this.match('semi')) {
      const procTarget = target.kind === 'call_or_index' ? target.target : target;
      const name = this.exprToQualifiedName(procTarget);
      const args = target.kind === 'call_or_index' ? target.args : [];
      return {
        kind: 'proc_call',
        name,
        args,
        span: mergeSpans(start.span, this.prev().span),
      };
    }

    this.addError(
      'SYN092',
      `Expected '<=', ':=', or ';' after statement target (found '${this.peek().lexeme || 'EOF'}').`,
      this.peek().span
    );
    this.syncToStatementEnd();
    return null;
  }

  private parseDelayMechanism(): { delayMode?: 'inertial' | 'transport'; reject?: Expr } {
    if (this.matchKw('transport')) {
      return { delayMode: 'transport' };
    }
    if (this.matchKw('reject')) {
      const reject = this.parseExpr();
      this.expect('keyword', 'inertial', 'SYN092', "Expected 'inertial' after 'reject <time>' in signal assignment.");
      return { delayMode: 'inertial', reject };
    }
    if (this.matchKw('inertial')) {
      return { delayMode: 'inertial' };
    }
    return {};
  }

  private parseWaveforms(allowMultiple = false): { value: Expr; after?: Expr }[] {
    if (this.matchKw('unaffected')) {
      return [];
    }
    const waveforms: { value: Expr; after?: Expr }[] = [];
    do {
      const val = this.parseExpr();
      let after: Expr | undefined;
      if (this.matchKw('after')) {
        after = this.parseExpr();
      }
      waveforms.push({ value: val, after });
    } while (allowMultiple && this.match('comma'));
    return waveforms;
  }

  private parseChoices(): Choice[] {
    const choices: Choice[] = [];
    do {
      const cStart = this.peek();
      if (this.matchKw('others')) {
        choices.push({ kind: 'others', span: cStart.span });
      } else {
        const expr = this.parseSimpleExpr();
        if (this.checkKw('to') || this.checkKw('downto')) {
          const dir = this.advance().lower as 'to' | 'downto';
          const right = this.parseSimpleExpr();
          choices.push({
            kind: 'range',
            range: { kind: 'bounds', left: expr, dir, right, span: mergeSpans(cStart.span, right.span) },
            span: mergeSpans(cStart.span, right.span),
          });
        } else {
          choices.push({ kind: 'expr', expr, span: expr.span });
        }
      }
    } while (this.match('bar'));
    return choices;
  }

  private parseAssocList(): AssocElem[] {
    this.expect('lparen', undefined, 'SYN093', "Expected '(' to start map/argument list.");
    const args: AssocElem[] = [];
    if (!this.check('rparen')) {
      do {
        const aStart = this.peek();
        const first = this.parseExpr();
        if (this.match('arrow')) {
          const actual = this.checkKw('open')
            ? ({ kind: 'open', span: this.advance().span } as Expr)
            : this.parseExpr();
          args.push({
            formal: first,
            actual,
            span: mergeSpans(aStart.span, actual.span),
          });
        } else {
          args.push({
            actual: first,
            span: first.span,
          });
        }
      } while (this.match('comma'));
    }
    this.expect('rparen', undefined, 'SYN094', "Expected ')' to close map/argument list.");
    return args;
  }

  private parseTargetOrCall(): Expr | null {
    if (this.check('lparen')) {
      return this.parseParenOrAggregate();
    }
    if (!this.check('ident')) {
      return null;
    }
    return this.parseNameExpr();
  }

  private parseExpr(): Expr {
    if (this.match('cond_op')) {
      const opTok = this.prev();
      const rhs = this.parsePrimary();
      return {
        kind: 'unary',
        op: '??',
        expr: rhs,
        span: mergeSpans(opTok.span, rhs.span),
      };
    }
    return this.parseLogical();
  }

  private parseLogical(): Expr {
    let left = this.parseRelation();
    let firstOp: string | null = null;
    while (this.peek().kind === 'keyword' && LOGICAL_OPS.has(this.peek().lower)) {
      const opTok = this.advance();
      const op = opTok.lower;
      if (firstOp === null) {
        firstOp = op;
      } else if (firstOp !== op || op === 'nand' || op === 'nor') {
        this.addError(
          'SYN095',
          `Parentheses are required when mixing '${firstOp}' and '${op}' (or chaining '${op}') in VHDL.`,
          opTok.span,
          `Wrap sub-expressions in parentheses, e.g., (a ${firstOp} b) ${op} c.`
        );
      }
      const right = this.parseRelation();
      left = {
        kind: 'binary',
        op,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  }

  private parseRelation(): Expr {
    let left = this.parseShift();
    const tok = this.peek();
    if (
      tok.kind === 'eq' ||
      tok.kind === 'neq' ||
      tok.kind === 'lt' ||
      tok.kind === 'lte' ||
      tok.kind === 'gt' ||
      tok.kind === 'gte'
    ) {
      this.advance();
      const right = this.parseShift();
      left = {
        kind: 'binary',
        op: tok.lexeme,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  }

  private parseShift(): Expr {
    let left = this.parseSimpleExpr();
    if (this.peek().kind === 'keyword' && SHIFT_OPS.has(this.peek().lower)) {
      const op = this.advance().lower;
      const right = this.parseSimpleExpr();
      left = {
        kind: 'binary',
        op,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  }

  private parseSimpleExpr(): Expr {
    let unaryOp: string | null = null;
    let unarySpan: SourceSpan | null = null;
    if (this.check('plus') || this.check('minus')) {
      const t = this.advance();
      unaryOp = t.lexeme;
      unarySpan = t.span;
    }

    let left = this.parseTerm();
    if (unaryOp && unarySpan) {
      left = {
        kind: 'unary',
        op: unaryOp,
        expr: left,
        span: mergeSpans(unarySpan, left.span),
      };
    }

    while (this.check('plus') || this.check('minus') || this.check('amp')) {
      const op = this.advance().lexeme;
      const right = this.parseTerm();
      left = {
        kind: 'binary',
        op,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  }

  private parseTerm(): Expr {
    let left = this.parseFactor();
    while (
      this.check('star') ||
      this.check('slash') ||
      this.checkKw('mod') ||
      this.checkKw('rem')
    ) {
      const op = this.advance().lower;
      const right = this.parseFactor();
      left = {
        kind: 'binary',
        op,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  }

  private parseFactor(): Expr {
    if (this.checkKw('not') || this.checkKw('abs')) {
      const opTok = this.advance();
      const expr = this.parsePrimary();
      return {
        kind: 'unary',
        op: opTok.lower,
        expr,
        span: mergeSpans(opTok.span, expr.span),
      };
    }

    const base = this.parsePrimary();
    if (this.match('pow')) {
      const exp = this.parsePrimary();
      return {
        kind: 'binary',
        op: '**',
        left: base,
        right: exp,
        span: mergeSpans(base.span, exp.span),
      };
    }
    return base;
  }

  private parsePrimary(): Expr {
    const tok = this.peek();

    if (tok.kind === 'int') {
      this.advance();
      if (this.check('ident') && TIME_UNITS.has(this.peek().lower)) {
        const unitTok = this.advance();
        return {
          kind: 'time',
          value: tok.intVal ?? 0,
          unit: unitTok.lower,
          span: mergeSpans(tok.span, unitTok.span),
        };
      }
      return { kind: 'int', value: tok.intVal ?? 0, raw: tok.lexeme, span: tok.span };
    }

    if (tok.kind === 'real') {
      this.advance();
      if (this.check('ident') && TIME_UNITS.has(this.peek().lower)) {
        const unitTok = this.advance();
        return {
          kind: 'time',
          value: tok.realVal ?? 0,
          unit: unitTok.lower,
          span: mergeSpans(tok.span, unitTok.span),
        };
      }
      return { kind: 'real', value: tok.realVal ?? 0, raw: tok.lexeme, span: tok.span };
    }

    if (tok.kind === 'char') {
      this.advance();
      return { kind: 'char', value: tok.lexeme, span: tok.span };
    }

    if (tok.kind === 'string') {
      this.advance();
      // Could be an operator function call like "+"(a, b)
      if (this.check('lparen')) {
        const args = this.parseAssocList();
        return {
          kind: 'call_or_index',
          target: { kind: 'ident', name: `"${tok.lexeme}"`, span: tok.span },
          args,
          span: mergeSpans(tok.span, this.prev().span),
        };
      }
      return { kind: 'string', value: tok.lexeme, span: tok.span };
    }

    if (tok.kind === 'bit_string') {
      this.advance();
      return {
        kind: 'bit_string',
        base: tok.bitBase ?? 'B',
        bits: tok.bitDigits ?? '',
        width: tok.bitWidth,
        signed: tok.bitSigned,
        span: tok.span,
      };
    }

    if (this.matchKw('open')) {
      return { kind: 'open', span: tok.span };
    }

    if (tok.kind === 'lparen') {
      return this.parseParenOrAggregate();
    }

    if (tok.kind === 'ident') {
      return this.parseNameExpr();
    }

    this.addError(
      'SYN096',
      `Unexpected '${tok.lexeme || 'end of input'}' where an expression was expected.`,
      tok.span
    );
    this.advance();
    return { kind: 'int', value: 0, raw: '0', span: tok.span };
  }

  private parseNameExpr(): Expr {
    const startTok = this.advance();
    let expr: Expr = { kind: 'ident', name: startTok.lexeme, span: startTok.span };

    while (true) {
      if (this.match('dot')) {
        const memberTok = this.matchKw('all')
          ? this.prev()
          : this.check('string')
          ? this.advance()
          : this.expectIdent('after "."');
        const memberName = memberTok.kind === 'string' ? `"${memberTok.lexeme}"` : memberTok.lexeme;
        expr = {
          kind: 'selected',
          target: expr,
          member: memberName,
          span: mergeSpans(expr.span, memberTok.span),
        };
        continue;
      }

      if (this.check('lparen')) {
        // Distinguish slice `a(3 downto 0)` vs call/index `a(i)` / `f(a => b)`
        if (this.looksLikeSliceRange()) {
          this.advance(); // consume '('
          const range = this.parseDiscreteRange();
          this.expect('rparen', undefined, 'SYN097', "Expected ')' after slice range.");
          expr = {
            kind: 'slice',
            target: expr,
            range,
            span: mergeSpans(expr.span, this.prev().span),
          };
        } else {
          const args = this.parseAssocList();
          expr = {
            kind: 'call_or_index',
            target: expr,
            args,
            span: mergeSpans(expr.span, this.prev().span),
          };
        }
        continue;
      }

      if (this.match('tick')) {
        // Qualified expression: type'(expr)
        if (this.check('lparen')) {
          const inner = this.parseParenOrAggregate();
          expr = {
            kind: 'qualified',
            typeName: this.exprToQualifiedName(expr),
            expr: inner,
            span: mergeSpans(expr.span, inner.span),
          };
          continue;
        }
        const attrTok = this.checkKw('range') ? this.advance() : this.expectIdent("after \"'\" attribute");
        let arg: Expr | undefined;
        if (this.match('lparen')) {
          arg = this.parseExpr();
          this.expect('rparen', undefined, 'SYN098', "Expected ')' after attribute argument.");
        }
        expr = {
          kind: 'attribute',
          target: expr,
          attr: attrTok.lower,
          arg,
          span: mergeSpans(expr.span, this.prev().span),
        };
        continue;
      }

      break;
    }

    return expr;
  }

  private exprToQualifiedName(e: Expr): string {
    if (e.kind === 'ident') return e.name;
    if (e.kind === 'selected') return `${this.exprToQualifiedName(e.target)}.${e.member}`;
    return 'unknown';
  }

  private looksLikeSliceRange(): boolean {
    // Scan at paren depth 1 for top-level 'to' or 'downto' before matching ')' or ',',
    // skipping nested balanced parens in O(1) using precomputed closeParen.
    const endIdx = this.closeParen.get(this.pos) ?? this.tokens.length - 1;
    let idx = this.pos + 1;
    while (idx < endIdx) {
      const t = this.tokens[idx];
      if (t.kind === 'lparen') {
        idx = (this.closeParen.get(idx) ?? idx) + 1;
        continue;
      }
      if (t.kind === 'comma' || t.kind === 'arrow') return false;
      if (t.kind === 'keyword' && (t.lower === 'to' || t.lower === 'downto')) {
        return true;
      }
      if (t.kind === 'tick') {
        const next = this.tokens[idx + 1];
        if (next && (next.lower === 'range' || next.lower === 'reverse_range')) {
          return true;
        }
      }
      idx++;
    }
    return false;
  }

  private parseParenOrAggregate(): Expr {
    const startTok = this.expect('lparen', undefined, 'SYN099', "Expected '('");
    if (this.check('rparen')) {
      const endTok = this.advance();
      return { kind: 'aggregate', elements: [], span: mergeSpans(startTok.span, endTok.span) };
    }

    // Check if it looks like named aggregate or positional aggregate
    const elements: { choices?: Choice[]; value: Expr; span: SourceSpan }[] = [];
    let isAggregate = false;

    do {
      const elemStart = this.peek();
      if (this.looksLikeAggregateChoice()) {
        isAggregate = true;
        const choices = this.parseChoices();
        this.expect('arrow', undefined, 'SYN100', "Expected '=>' in aggregate.");
        const value = this.parseExpr();
        elements.push({ choices, value, span: mergeSpans(elemStart.span, value.span) });
      } else {
        const value = this.parseExpr();
        elements.push({ value, span: value.span });
      }
    } while (this.match('comma') && (isAggregate = true));

    const endTok = this.expect('rparen', undefined, 'SYN101', "Expected ')' to close expression or aggregate.");

    if (!isAggregate && elements.length === 1 && !elements[0].choices) {
      return {
        kind: 'paren',
        expr: elements[0].value,
        span: mergeSpans(startTok.span, endTok.span),
      };
    }

    return {
      kind: 'aggregate',
      elements,
      span: mergeSpans(startTok.span, endTok.span),
    };
  }

  private looksLikeAggregateChoice(): boolean {
    let idx = this.pos;
    while (idx < this.tokens.length) {
      const t = this.tokens[idx];
      if (t.kind === 'lparen') {
        const closeIdx = this.closeParen.get(idx);
        if (closeIdx === undefined) return false;
        idx = closeIdx + 1;
        continue;
      }
      if (t.kind === 'rparen' || t.kind === 'comma' || t.kind === 'semi') return false;
      if (t.kind === 'arrow') return true;
      idx++;
    }
    return false;
  }
}
