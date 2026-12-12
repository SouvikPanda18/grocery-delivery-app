import { Request, Response, NextFunction } from "express";
import { prisma } from "../config/prisma.js";
import bcrypt from "bcrypt";

// GET /api/admin/stats
export const getAdminStats = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [totalOrders, totalUsers, totalProducts, outOfStock, totalPartners, recentOrders] =
      await Promise.all([
        prisma.order.count({ where: { NOT: [{ paymentMethod: "card", isPaid: false }] } }),
        prisma.user.count(),
        prisma.product.count(),
        prisma.product.count({ where: { stock: { lte: 0 } } }),
        prisma.deliveryPartner.count(),
        prisma.order.findMany({
          where: { NOT: [{ paymentMethod: "card", isPaid: false }] },
          orderBy: { createdAt: "desc" },
          take: 8,
          include: {
            user: { select: { name: true, email: true } },
            deliveryPartner: { select: { name: true, phone: true } },
          },
        }),
      ]);

    res.json({ totalOrders, totalUsers, totalProducts, outOfStock, totalPartners, recentOrders });
  } catch (error) {
    next(error);
  }
};

// GET /api/admin/delivery-partners
export const getDeliveryPartners = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const partners = await prisma.deliveryPartner.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        vehicleType: true,
        isActive: true,
        createdAt: true,
      },
    });
    res.json({ partners });
  } catch (error) {
    next(error);
  }
};

// POST /api/admin/delivery-partners
export const createDeliveryPartner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, email, password, phone, vehicleType } = req.body;

    if (!name || !email || !password || !phone) {
      res.status(400).json({ message: "Please provide all required fields" });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const partner = await prisma.deliveryPartner.create({
      data: {
        name,
        email: email.toLowerCase(),
        password: hashedPassword,
        phone,
        vehicleType,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        vehicleType: true,
        isActive: true,
        createdAt: true,
      },
    });

    res.status(201).json({ partner });
  } catch (error: any) {
    if (error.code === "P2002") {
      res.status(409).json({ message: "A partner with this email already exists" });
      return;
    }
    next(error);
  }
};

// PUT /api/admin/delivery-partners/:id
export const updateDeliveryPartners = async (req: Request, res: Response) => {
  const { name, phone, vehicleType, isActive } = req.body;
  const data: any = {};

  if (name) data.name = name;
  if (phone) data.phone = phone;
  if (vehicleType) data.vehicleType = vehicleType;
   data.isActive = isActive; // Fixed false handling

  try {
    const partner = await prisma.deliveryPartner.update({
      where: { id: String(req.params.id) },
      data,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        vehicleType: true,
        isActive: true,
      },
    });
    res.json({ partner });
  } catch {
    res.status(404).json({ message: "Partner not found" });
  }
};

// PUT /api/admin/orders/:id/assign
export const assignDeliveryPartner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { partnerId } = req.body;

    const [order, partner] = await Promise.all([
      prisma.order.findUnique({ where: { id: String(req.params.id)} }),
      prisma.deliveryPartner.findUnique({ where: { id: partnerId } }),
    ]);

    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    if (!partner) {
      res.status(404).json({ message: "Delivery partner not found" });
      return;
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000)); // Fixed 6-digit OTP
    let status = order.status;
    const history: any[] = Array.isArray(order.statusHistory) ? order.statusHistory : [];

    if (order.status === "Placed" || order.status === "Confirmed") {
      status = "Assigned";
      history.push({
        status: "Assigned",
        note: `Assigned to ${partner.name}`,
        timestamp: new Date(),
      });
    }

    const updatedOrder = await prisma.order.update({
      where: { id: order.id },
      data: {
        deliveryPartnerId: partner.id,
        deliveryOtp: otp,
        status,
        statusHistory: history,
      },
    });

    res.json({ order: updatedOrder });
  } catch (error) {
    next(error);
  }
};