-- Roles are now Employee / Manager. Admin and Supervisor become Manager; everything else Employee.
UPDATE users SET role = CASE WHEN role IN ('Admin', 'Supervisor', 'Manager') THEN 'Manager' ELSE 'Employee' END;
