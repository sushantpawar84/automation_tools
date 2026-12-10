/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

/** Deterministic SOAP/REST/WSDL endpoints used by the regression tests. Listens on 127.0.0.1 only. */
const PORT = Number(process.env.MOCK_PORT ?? 4010);
const SECRET = process.env.E2E_SECRET_TOKEN ?? 's3cr3t-value';
const ENV = 'http://schemas.xmlsoap.org/soap/envelope/';
const NS = 'http://example.com/account';

const soap = (inner: string) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="${ENV}" xmlns:acc="${NS}"><soapenv:Body>${inner}</soapenv:Body></soapenv:Envelope>`;
const fault = (msg: string) => soap(`<soapenv:Fault><faultcode>soapenv:Server</faultcode><faultstring>${msg}</faultstring></soapenv:Fault>`);

const WSDL = `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions name="AccountService" targetNamespace="${NS}" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:tns="${NS}" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <wsdl:types>
    <xsd:schema targetNamespace="${NS}" elementFormDefault="qualified">
      <xsd:include schemaLocation="types.xsd"/>
      <xsd:element name="GetBalance">
        <xsd:complexType><xsd:sequence>
          <xsd:element name="AccountId" type="xsd:string"/>
          <xsd:element name="Currency" type="xsd:string" minOccurs="0"/>
          <xsd:element name="Filter" type="tns:FilterType" minOccurs="0"/>
        </xsd:sequence></xsd:complexType>
      </xsd:element>
      <xsd:element name="GetBalanceResponse"><xsd:complexType><xsd:sequence><xsd:element name="Balance" type="xsd:decimal"/></xsd:sequence></xsd:complexType></xsd:element>
    </xsd:schema>
  </wsdl:types>
  <wsdl:message name="GetBalanceRequest"><wsdl:part name="parameters" element="tns:GetBalance"/></wsdl:message>
  <wsdl:message name="GetBalanceResponse"><wsdl:part name="parameters" element="tns:GetBalanceResponse"/></wsdl:message>
  <wsdl:message name="PingRequest"><wsdl:part name="parameters" element="tns:Ping"/></wsdl:message>
  <wsdl:portType name="AccountPortType">
    <wsdl:operation name="GetBalance"><wsdl:input message="tns:GetBalanceRequest"/><wsdl:output message="tns:GetBalanceResponse"/></wsdl:operation>
    <wsdl:operation name="Ping"><wsdl:input message="tns:PingRequest"/><wsdl:output message="tns:GetBalanceResponse"/></wsdl:operation>
  </wsdl:portType>
  <wsdl:binding name="AccountBinding" type="tns:AccountPortType">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <wsdl:operation name="GetBalance"><soap:operation soapAction="urn:GetBalance"/><wsdl:input><soap:body use="literal"/></wsdl:input><wsdl:output><soap:body use="literal"/></wsdl:output></wsdl:operation>
    <wsdl:operation name="Ping"><soap:operation soapAction="urn:Ping"/><wsdl:input><soap:body use="literal"/></wsdl:input><wsdl:output><soap:body use="literal"/></wsdl:output></wsdl:operation>
  </wsdl:binding>
  <wsdl:service name="AccountService">
    <wsdl:port name="AccountPort" binding="tns:AccountBinding"><soap:address location="http://127.0.0.1:${PORT}/soap/account"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>`;

const TYPES_XSD = `<?xml version="1.0"?>
<xsd:schema targetNamespace="${NS}" elementFormDefault="qualified" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="${NS}">
  <xsd:complexType name="FilterType"><xsd:sequence><xsd:element name="FromDate" type="xsd:date"/><xsd:element name="ToDate" type="xsd:date" minOccurs="0"/></xsd:sequence></xsd:complexType>
  <xsd:element name="Ping"><xsd:complexType><xsd:sequence><xsd:element name="Message" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element>
</xsd:schema>`;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function send(res: ServerResponse, status: number, body: string, type = 'text/xml;charset=UTF-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const body = await readBody(req);
  const p = url.pathname;

  if (p === '/health') return send(res, 200, 'ok', 'text/plain');
  if (p === '/wsdl/account.wsdl') return send(res, 200, WSDL);
  if (p === '/wsdl/types.xsd') return send(res, 200, TYPES_XSD);
  if (p === '/wsdl/redirect') {
    res.writeHead(302, { Location: 'http://blocked.example.com/evil.wsdl' });
    return res.end();
  }
  if (p === '/wsdl/doctype') return send(res, 200, '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///c:/windows/win.ini">]><definitions>&e;</definitions>');

  if (p === '/soap/account' && req.method === 'POST') {
    if (!req.headers['soapaction'] && !String(req.headers['content-type']).includes('soap+xml')) return send(res, 400, fault('Missing SOAPAction'));
    if (body.includes('GetBalance')) {
      const id = body.match(/AccountId>([^<]*)</)?.[1] ?? '';
      if (id === '1001') return send(res, 200, soap(`<acc:GetBalanceResponse><acc:StatusCode>0</acc:StatusCode><acc:Balance>250.00</acc:Balance></acc:GetBalanceResponse>`));
      return send(res, 200, soap(`<acc:GetBalanceResponse><acc:StatusCode>404</acc:StatusCode><acc:Message>Account not found</acc:Message></acc:GetBalanceResponse>`));
    }
    if (body.includes('Login')) {
      if (body.includes(`>${SECRET}<`)) return send(res, 200, soap(`<acc:LoginResponse><acc:SessionToken>tok-123</acc:SessionToken><acc:Echo>${SECRET}</acc:Echo></acc:LoginResponse>`));
      return send(res, 500, fault('Invalid credentials'));
    }
    if (body.includes('CloseAccount')) return send(res, 500, fault('Account cannot be closed'));
    if (body.includes('Slow')) {
      await new Promise((r) => setTimeout(r, 4000));
      return send(res, 200, soap('<acc:SlowResponse/>'));
    }
    return send(res, 500, fault('Unknown operation'));
  }

  const acct = p.match(/^\/api\/accounts\/([^/]+)$/);
  if (acct && req.method === 'GET') {
    if (req.headers['authorization'] !== 'Bearer tok-123') return send(res, 401, JSON.stringify({ error: 'unauthorized' }), 'application/json');
    if (acct[1] === '1001') return send(res, 200, JSON.stringify({ id: '1001', status: 'ACTIVE', balance: 250, owner: { name: 'Test User' } }), 'application/json');
    return send(res, 404, JSON.stringify({ error: 'not found' }), 'application/json');
  }
  if (acct && req.method === 'DELETE') return send(res, 204, '', 'application/json');
  if (p === '/api/transfers' && req.method === 'POST') {
    try {
      const t = JSON.parse(body) as { amount?: number };
      if (!t.amount || t.amount <= 0) return send(res, 400, JSON.stringify({ error: 'invalid amount' }), 'application/json');
      return send(res, 201, JSON.stringify({ transferId: 'T-1', status: 'SCHEDULED' }), 'application/json');
    } catch {
      return send(res, 400, JSON.stringify({ error: 'invalid json' }), 'application/json');
    }
  }
  send(res, 404, 'not found', 'text/plain');
});

server.listen(PORT, '127.0.0.1', () => console.log(`Mock services listening on http://127.0.0.1:${PORT}`));
